import { leaveChurch } from "@/features/privacy/service";
import { describe, expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { updatePerson } from "@/features/persons/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { db } from "@/lib/db";
import { apiKeyActorFor, instanceAdministrator, createChurchRow, linkLogin, ministryRow, regularLogin } from "@test/db/factories";
import { deleteAccount, exportAccountData } from "./service";

describe("exportAccountData", () => {
    it("lists every Church the person belongs to, with their role and whether the Link is active", async () => {
        const [central, norte, stranger] = [
            await createChurchRow({ name: "IASD Central" }),
            await createChurchRow({ name: "IASD Norte" }),
            await createChurchRow({ name: "IASD Sul" }),
        ];
        const { login, actor } = await regularLogin();
        await linkLogin(login, central, { churchAdministrator: true });
        await linkLogin(login, norte, { active: false });
        const { login: other } = await regularLogin();
        await linkLogin(other, stranger);

        const data = await exportAccountData(actor);

        expect(data.links).toMatchObject([
            {
                church: { id: central.id, name: "IASD Central" },
                link: { churchAdministrator: true, active: true },
                consent: { state: "notRequested" },
            },
            { church: { id: norte.id, name: "IASD Norte" }, link: { churchAdministrator: false, active: false } },
        ]);
    });

    it("shows, per Link, the church office, the Guest mark and the Ministries served (not deleted), by name", async () => {
        const church = await createChurchRow({ name: "IASD Central" });
        const { login, actor } = await regularLogin();
        const link = await linkLogin(login, church);
        await db.link.update({ where: { id: link.id }, data: { churchOffice: "Deacon", guest: true, guestFrom: "IASD Norte" } });
        const [sound, reception, gone] = await Promise.all(["Sound", "Reception", "Gone"].map((name) => ministryRow(church, name)));
        await db.ministryPerson.createMany({
            data: [
                { ministryId: sound!.id, linkId: link.id },
                { ministryId: reception!.id, linkId: link.id },
                { ministryId: gone!.id, linkId: link.id },
            ],
        });
        // A serving mark ended, and a Ministry deleted, are no longer served
        await db.ministryPerson.updateMany({ where: { ministryId: reception!.id }, data: { deletedAt: new Date() } });
        await db.ministry.update({ where: { id: gone!.id }, data: { deletedAt: new Date() } });

        const [exported] = (await exportAccountData(actor)).links;

        expect(exported).toMatchObject({
            link: { churchOffice: "Deacon", guest: true, guestFrom: "IASD Norte" },
            ministries: [{ id: sound!.id, name: "Sound", serving: true }],
        });
    });

    it("is the login's own data, so its API keys may export it too", async () => {
        const church = await createChurchRow();
        const { login } = await regularLogin();
        await linkLogin(login, church);
        expect((await exportAccountData(apiKeyActorFor(login))).links).toMatchObject([{ church: { id: church.id } }]);
    });

    it("has no Links for a person linked to no Church", async () => {
        const { actor } = await regularLogin();
        expect((await exportAccountData(actor)).links).toEqual([]);
    });
});

describe("deleteAccount", () => {
    it("erases the person's serving and leader marks, Links, Person and login, keeping everyone else's", async () => {
        const [central, norte] = [await createChurchRow(), await createChurchRow()];
        const { login, actor } = await regularLogin();
        const links = [await linkLogin(login, central), await linkLogin(login, norte, { active: false })];
        const { login: other } = await regularLogin();
        const otherLink = await linkLogin(other, central);
        const sound = await ministryRow(central, "Sound");
        await db.ministryPerson.createMany({ data: [links[0]!, otherLink].map((link) => ({ ministryId: sound.id, linkId: link.id })) });
        await db.ministryLeader.createMany({ data: [links[0]!, otherLink].map((link) => ({ ministryId: sound.id, linkId: link.id })) });

        await deleteAccount(actor, { confirmEmail: login.email });

        expect(await db.user.count({ where: { id: login.id } })).toBe(0);
        expect(await db.person.count({ where: { id: login.personId } })).toBe(0);
        expect(await db.link.findMany({ where: { churchId: { in: [central.id, norte.id] } }, select: { id: true } })).toEqual([
            { id: otherLink.id },
        ]);
        // Erased, not ended logically: no anonymised trace of the person stays
        expect(await db.ministryPerson.findMany({ where: { ministryId: sound.id }, select: { linkId: true } })).toEqual([
            { linkId: otherLink.id },
        ]);
        expect(await db.ministryLeader.findMany({ where: { ministryId: sound.id }, select: { linkId: true } })).toEqual([
            { linkId: otherLink.id },
        ]);
    });

    it("tells the webhooks of every Church where the login had a Link, inactive ones included, with ids only", async () => {
        const [central, norte, stranger] = [await createChurchRow(), await createChurchRow(), await createChurchRow()];
        const { login, actor } = await regularLogin();
        await linkLogin(login, central);
        await linkLogin(login, norte, { active: false });
        const endpoints = [];
        for (const church of [central, norte, stranger]) {
            const admin = await regularLogin();
            await linkLogin(admin.login, church, { churchAdministrator: true });
            const context = await resolveChurchContext(admin.actor, { id: church.id });
            const endpoint = await createWebhookEndpoint(context, {
                url: "https://hooks.example.com/a",
                description: null,
                events: ["person.removed"],
            });
            endpoints.push({ context, endpoint });
        }

        await deleteAccount(actor, { confirmEmail: login.email });

        const delivered = [];
        for (const { context, endpoint } of endpoints) {
            const { data } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
            delivered.push(data.map(({ eventType, payload }) => ({ eventType, data: (payload as { data: unknown }).data })));
        }
        expect(delivered).toEqual([
            [{ eventType: "person.removed", data: { personId: login.personId, churchId: central.id } }],
            [{ eventType: "person.removed", data: { personId: login.personId, churchId: norte.id } }],
            [],
        ]);
    });

    it("removes each Link as removal does: the deliveries naming the person erased in each Church, each removal audited", async () => {
        const [central, norte] = [await createChurchRow(), await createChurchRow()];
        const { login, actor } = await regularLogin();
        await linkLogin(login, central);
        await linkLogin(login, norte, { active: false });
        const admin = await regularLogin();
        await linkLogin(admin.login, central, { churchAdministrator: true });
        const context = await resolveChurchContext(admin.actor, { id: central.id });
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/a",
            description: null,
            events: ["person.updated", "person.removed"],
        });
        await updatePerson(context, login.personId, { churchOffice: "Elder" });
        await updatePerson(context, admin.login.personId, { churchOffice: "Pastor" });

        await deleteAccount(actor, { confirmEmail: login.email });

        const left = await db.webhookDelivery.findMany({ where: { endpointId: endpoint.id }, select: { eventType: true, personId: true } });
        expect(left).toEqual(
            expect.arrayContaining([
                { eventType: "person.updated", personId: admin.login.personId },
                { eventType: "person.removed", personId: login.personId },
            ]),
        );
        expect(left).toHaveLength(2);
        const removals = await db.auditLog.findMany({
            where: { action: "link.remove", entityId: login.personId },
            select: { churchId: true, userId: true, metadata: true },
        });
        expect(removals).toEqual(
            expect.arrayContaining(
                [central, norte].map(({ id }) => ({ churchId: id, userId: login.id, metadata: { reason: "accountDeletion" } })),
            ),
        );
        expect(removals).toHaveLength(2);
    });

    it("is refused while the person is the last active administrator of a Church, naming those Churches", async () => {
        const [zion, alone, shared, inactive, deleted] = [
            await createChurchRow({ name: "IASD Zion" }),
            await createChurchRow({ name: "IASD Alone" }),
            await createChurchRow({ name: "IASD Shared" }),
            await createChurchRow({ name: "IASD Inactive Link" }),
            await createChurchRow({ name: "IASD Deleted" }),
        ];
        const { login, actor } = await regularLogin();
        for (const church of [zion, alone, shared, deleted]) await linkLogin(login, church, { churchAdministrator: true });
        await linkLogin(login, inactive, { churchAdministrator: true, active: false });
        const { login: other } = await regularLogin();
        await linkLogin(other, shared, { churchAdministrator: true });
        // An inactive administrator doesn't count as the other one
        const { login: dormant } = await regularLogin();
        await linkLogin(dormant, alone, { churchAdministrator: true, active: false });
        await db.church.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });

        const error = await deleteAccount(actor, { confirmEmail: login.email }).catch((caught: unknown) => caught);

        expect(error).toMatchObject({ status: 409, code: "LAST_CHURCH_ADMINISTRATOR", details: { churches: ["IASD Alone", "IASD Zion"] } });
        expect(await db.user.count({ where: { id: login.id } })).toBe(1);
        expect(await db.link.count({ where: { personId: login.personId } })).toBe(5);
    });
});

it("account export resolves an actor separately in each Church after their removal from only one", async () => {
    const central = await createChurchRow({ name: "Central" });
    const norte = await createChurchRow({ name: "Norte" });
    const own = await regularLogin();
    const author = await regularLogin({ name: "Church actor" });
    const keeper = await regularLogin();
    await linkLogin(keeper.login, central, { churchAdministrator: true });
    for (const church of [central, norte]) {
        await linkLogin(own.login, church);
        await linkLogin(author.login, church, { churchAdministrator: true });
        await updatePerson(await resolveChurchContext(author.actor, { id: church.id }), own.login.personId, { notes: "Personal notes" });
    }
    await leaveChurch(author.actor, central.id, { confirmation: central.name });
    const exported = await exportAccountData(own.actor);
    const first = exported.links.find((block) => block.church.id === central.id)!;
    const second = exported.links.find((block) => block.church.id === norte.id)!;
    expect(first.history.find((entry) => entry.action === "person.update")?.actor).toEqual({ kind: "removed", name: null });
    expect(second.history.find((entry) => entry.action === "person.update")?.actor).toEqual({ kind: "person", name: "Church actor" });
});

it("keeps the last Instance administrator even after e-mail confirmation", async () => {
    const { login, actor } = await instanceAdministrator();
    await expect(deleteAccount(actor, { confirmEmail: login.email })).rejects.toMatchObject({ status: 409, code: "LAST_ADMIN" });
});
