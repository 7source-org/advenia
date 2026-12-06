import { describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { getPerson, registerPerson, updatePerson } from "@/features/persons/service";
import { createWebhookEndpoint } from "@/features/webhooks/service";
import { ApiError } from "@/lib/api/errors";
import { db } from "@/lib/db";
import { uploadFile } from "@/lib/storage";
import { emitEvent } from "@/lib/webhooks";
import { apiKeyActorFor, createChurchRow, instanceAdministrator, linkLogin, personWithoutLogin, regularLogin } from "@test/db/factories";
import { storedFiles } from "@test/helpers/memory-storage";
import { removePerson } from "./service";

// Files go to an in-memory bucket
vi.mock("@/lib/storage", () => import("@test/helpers/memory-storage"));

/** A Church and one of its Church administrators, with their Church context. */
async function churchWithAdministrator() {
    const church = await createChurchRow();
    const admin = await regularLogin({ name: "Ana Admin" });
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

/** Expects the call to fail with this ApiError status and code. */
async function failure(call: Promise<unknown>, status: number, code: string) {
    const error = await call.then(
        () => null,
        (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, code });
}

/** Every event the Church's webhooks were sent, in order, by type and data. */
async function eventsOf(churchId: string) {
    const deliveries = await db.webhookDelivery.findMany({
        where: { endpoint: { churchId } },
        select: { eventType: true, payload: true },
        orderBy: { createdAt: "asc" },
    });
    return deliveries.map(({ eventType, payload }) => ({ type: eventType, data: (payload as { data: unknown }).data }));
}

const ALL_EVENTS = [
    "person.removed",
    "person.updated",
    "person.deactivated",
    "ministry.person_removed",
    "ministry.leader_removed",
    "church.administrator_removed",
] as const;

describe("removing a Person from a Church", () => {
    it("erases a Person without a login with their Link, marks, notes, Invitation and photo file", async () => {
        const { context } = await churchWithAdministrator();
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        const davi = await registerPerson(context, {
            name: "Davi Lima",
            email: "davi@example.com",
            notes: "Private note",
            ministryIds: [sound.id],
            invite: true,
        });
        const photoKey = `persons/photos/${davi.id}`;
        await uploadFile({ key: photoKey, body: new Uint8Array([1, 2, 3]), contentType: "image/png" });
        await db.person.update({ where: { id: davi.id }, data: { photoKey } });

        await removePerson(context, davi.id, { confirmation: "Davi Lima" });

        expect(await db.person.count({ where: { id: davi.id } })).toBe(0);
        expect(await db.link.count({ where: { personId: davi.id } })).toBe(0);
        expect(await db.ministryPerson.count({ where: { ministryId: sound.id } })).toBe(0);
        expect(await db.invitation.count({ where: { personId: davi.id } })).toBe(0);
        expect(storedFiles.has(photoKey)).toBe(false);
        // Not found anywhere from then on
        await failure(getPerson(context, davi.id), 404, "PERSON_NOT_FOUND");
        await failure(removePerson(context, davi.id, { confirmation: "Davi Lima" }), 404, "PERSON_NOT_FOUND");
    });

    it("takes only this Church's Link of a login, with its role and leaderships, active or not, without deactivating first", async () => {
        const { church, context } = await churchWithAdministrator();
        const other = await createChurchRow();
        const bruno = await regularLogin({ name: "Bruno Lima" });
        await linkLogin(bruno.login, church, { churchAdministrator: true });
        const elsewhere = await linkLogin(bruno.login, other);
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        await nameMinistryLeader(context, sound.id, { personId: bruno.login.personId });
        await addMinistryPerson(context, sound.id, { personId: bruno.login.personId });

        // Another administrator: the role goes with the Link
        await removePerson(context, bruno.login.personId, { confirmation: "Bruno Lima" });

        expect(await db.link.findMany({ where: { personId: bruno.login.personId }, select: { id: true } })).toEqual([{ id: elsewhere.id }]);
        expect(await db.person.count({ where: { id: bruno.login.personId } })).toBe(1);
        expect(await db.user.count({ where: { id: bruno.login.id } })).toBe(1);
        expect(await db.ministryLeader.count({ where: { ministryId: sound.id } })).toBe(0);
        expect(await db.ministryPerson.count({ where: { ministryId: sound.id } })).toBe(0);
        await failure(resolveChurchContext(bruno.actor, { id: church.id }), 404, "CHURCH_NOT_FOUND");

        // An inactive Person goes too
        const { person: carla } = await personWithoutLogin(church, { name: "Carla Dias", phone: "+5511987654321", active: false });
        await removePerson(context, carla.id, { confirmation: "Carla Dias" });
        expect(await db.person.count({ where: { id: carla.id } })).toBe(0);
    });

    it("erases the deliveries of this Church naming the Person, keeping others, and tells integrations to erase them", async () => {
        const { church, context } = await churchWithAdministrator();
        await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: [...ALL_EVENTS],
        });
        const other = await createChurchRow();
        const otherAdmin = await regularLogin();
        await linkLogin(otherAdmin.login, other, { churchAdministrator: true });
        const otherEndpoint = await createWebhookEndpoint(await resolveChurchContext(otherAdmin.actor, { id: other.id }), {
            url: "https://hooks.example.com/other",
            description: null,
            events: ["person.updated"],
        });
        const bruno = await regularLogin({ name: "Bruno Lima" });
        await linkLogin(bruno.login, church, { churchAdministrator: true });
        await linkLogin(bruno.login, other);
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        await nameMinistryLeader(context, sound.id, { personId: bruno.login.personId });
        await addMinistryPerson(context, sound.id, { personId: bruno.login.personId });
        const carla = await registerPerson(context, { name: "Carla Dias", phone: "+5511987654321" });
        await updatePerson(context, carla.id, { churchOffice: "Deaconess" });
        await updatePerson(context, bruno.login.personId, { churchOffice: "Elder" });
        await emitEvent({ churchId: other.id, type: "person.updated", data: {}, personId: bruno.login.personId });

        await removePerson(context, bruno.login.personId, { confirmation: "Bruno Lima" });

        // Only what names someone else is left, then the order to erase: the marks that fell sent nothing of their own
        expect(await eventsOf(church.id)).toEqual([
            { type: "person.updated", data: expect.objectContaining({ id: carla.id }) },
            { type: "person.removed", data: { personId: bruno.login.personId, churchId: church.id } },
        ]);
        expect(await db.webhookDelivery.count({ where: { endpointId: otherEndpoint.id, personId: bruno.login.personId } })).toBe(1);
    });

    it("keeps the audit history with no personal data, recording the removal and its reason", async () => {
        const { context, admin } = await churchWithAdministrator();
        const davi = await registerPerson(context, { name: "Davi Lima", phone: "+5511988887777" });
        await updatePerson(context, davi.id, { churchOffice: "Deacon" });

        await removePerson(context, davi.id, { confirmation: "Davi Lima" });

        const { data: entries } = await listChurchAuditLogs(
            context,
            listAuditLogsQuery.parse({ entityId: davi.id, sort: "createdAt:asc" }),
        );
        expect(entries.map(({ action, user, metadata }) => ({ action, userId: user?.id, metadata }))).toEqual([
            { action: "person.create", userId: admin.login.id, metadata: { fields: ["name", "phone"] } },
            { action: "person.update", userId: admin.login.id, metadata: { fields: ["churchOffice"] } },
            { action: "link.remove", userId: admin.login.id, metadata: { reason: "administrator" } },
        ]);
    });

    it("asks for the Person's name typed, removing nothing otherwise", async () => {
        const { context } = await churchWithAdministrator();
        const davi = await registerPerson(context, { name: "Davi Lima", phone: "+5511988887777" });

        await failure(removePerson(context, davi.id, { confirmation: "Davi" }), 400, "CONFIRMATION_MISMATCH");
        await expect(getPerson(context, davi.id)).resolves.toMatchObject({ name: "Davi Lima" });
        // Surrounding spaces don't count
        await removePerson(context, davi.id, { confirmation: "  Davi Lima " });
        await failure(getPerson(context, davi.id), 404, "PERSON_NOT_FOUND");
    });

    it("refuses removing the Church's last active administrator", async () => {
        const { context, admin } = await churchWithAdministrator();

        await failure(removePerson(context, admin.login.personId, { confirmation: "Ana Admin" }), 409, "LAST_CHURCH_ADMINISTRATOR");
        await expect(getPerson(context, admin.login.personId)).resolves.toMatchObject({ churchAdministrator: true });
    });

    it("is the Church's administrators' only, from a signed-in session, never an API key", async () => {
        const { church, context, admin } = await churchWithAdministrator();
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        const lia = await regularLogin({ name: "Lia Leader" });
        await linkLogin(lia.login, church);
        await nameMinistryLeader(context, sound.id, { personId: lia.login.personId });
        const davi = await registerPerson(context, { name: "Davi Lima", phone: "+5511988887777", ministryIds: [sound.id] });
        const input = { confirmation: "Davi Lima" };

        const keyContext = await resolveChurchContext(apiKeyActorFor(admin.login), { id: church.id });
        await failure(removePerson(keyContext, davi.id, input), 403, "SESSION_REQUIRED");
        await failure(removePerson(await resolveChurchContext(lia.actor, { id: church.id }), davi.id, input), 403, "FORBIDDEN");
        const instance = await instanceAdministrator();
        await failure(removePerson(await resolveChurchContext(instance.actor, { id: church.id }), davi.id, input), 403, "FORBIDDEN");
        // Another Church's administrator can't reach them
        const elsewhere = await churchWithAdministrator();
        await failure(removePerson(elsewhere.context, davi.id, input), 404, "PERSON_NOT_FOUND");

        await expect(getPerson(context, davi.id)).resolves.toMatchObject({ name: "Davi Lima" });
    });
});
