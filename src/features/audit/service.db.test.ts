import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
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
