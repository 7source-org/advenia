import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { registerPerson } from "@/features/persons/service";
import { removePerson } from "@/features/privacy/service";
import { createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { listAuditLogsQuery } from "./schemas";
import { listAuditLogs, listChurchAuditLogs } from "./service";

const query = listAuditLogsQuery.parse({});

/** A Church with its own administrator, and one settings change recorded in it. */
async function churchWithAnEntry(name: string) {
    const church = await createChurchRow({ name });
    const { login, actor } = await regularLogin();
    await linkLogin(login, church, { churchAdministrator: true });
    await updateChurch(actor, church.id, { name: `${name} renamed` });
    return { church, actor, context: await resolveChurchContext(actor, { id: church.id }) };
}

describe("listChurchAuditLogs", () => {
    it("shows a Church administrator their Church's entries and never another Church's", async () => {
        const a = await churchWithAnEntry("A");
        const b = await churchWithAnEntry("B");

        const entries = await listChurchAuditLogs(a.context, query);
        expect(entries.data).toEqual([
            expect.objectContaining({
                action: "church.update",
                entityId: a.church.id,
                user: expect.objectContaining({ id: a.actor.userId }),
            }),
        ]);
        expect(entries.pagination.total).toBe(1);
        expect((await listChurchAuditLogs(b.context, query)).data.map((entry) => entry.entityId)).toEqual([b.church.id]);
    });

    it("names the Person an entry is about while they are one of the Church's, and no one once removed", async () => {
        const { church, context } = await churchWithAnEntry("A");
        const davi = await registerPerson(context, { name: "Davi Lima", phone: "+5511988887777" });
        const bruno = await regularLogin({ name: "Bruno Lima" });
        await linkLogin(bruno.login, church, { churchAdministrator: true });
        const brunoContext = await resolveChurchContext(bruno.actor, { id: church.id });
        const eva = await registerPerson(brunoContext, { name: "Eva Dias", phone: "+5511977776666" });
        // Elsewhere, Bruno is still someone: in this Church's log he is a removed person
        await linkLogin(bruno.login, await createChurchRow());

        const named = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "person.create" }));
        expect(named.data.map(({ entityName }) => entityName).sort()).toEqual(["Davi Lima", "Eva Dias"]);

        await removePerson(context, davi.id, { confirmation: "Davi Lima" });
        await removePerson(context, bruno.login.personId, { confirmation: "Bruno Lima" });

        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "person.create" }));
        expect(data.find(({ entityId }) => entityId === davi.id)).toMatchObject({ entity: "person", entityName: null });
        // The entry Bruno made stays, by no one's name
        expect(data.find(({ entityId }) => entityId === eva.id)).toMatchObject({
            entityName: "Eva Dias",
            user: { id: bruno.login.id, name: null, email: null },
        });
    });

    it("lets an Instance administrator read any Church's log without a Link", async () => {
        const a = await churchWithAnEntry("A");
        const { actor } = await instanceAdministrator();

        const entries = await listChurchAuditLogs(await resolveChurchContext(actor, { id: a.church.id }), query);
        expect(entries.data.map((entry) => entry.action)).toEqual(["church.update"]);
    });

    it("is forbidden to a linked login without the Church administrator role", async () => {
        const a = await churchWithAnEntry("A");
        const { login, actor } = await regularLogin();
        await linkLogin(login, a.church);

        await expect(listChurchAuditLogs(await resolveChurchContext(actor, { id: a.church.id }), query)).rejects.toMatchObject({
            status: 403,
        });
    });
});

describe("listAuditLogs (instance level)", () => {
    it("lists instance-level acts only, never what happened inside a Church", async () => {
        const a = await churchWithAnEntry("A");
        const { actor } = await instanceAdministrator();
        await updateChurch(actor, a.church.id, { slug: "a-moved" });

        const entries = await listAuditLogs(actor, listAuditLogsQuery.parse({ action: "church." }));
        expect(entries.data.map((entry) => entry.action)).toEqual(["church.slug-change"]);
    });

    it("is forbidden to anyone but an Instance administrator, a Church administrator too", async () => {
        const a = await churchWithAnEntry("A");

        await expect(listAuditLogs(a.actor, query)).rejects.toMatchObject({ status: 403 });
    });
});
