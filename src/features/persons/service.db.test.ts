import { getPreferences } from "@/features/preferences/service";
import { whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";
import { confirmWhatsAppOptOut } from "@/features/whatsapp/service";
import { queuedEmails } from "@test/db/emails";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { deleteAccount } from "@/features/account/service";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs, listChurchAuditLogs } from "@/features/audit/service";
import { type ChurchContext, openChurch, resolveChurchContext } from "@/features/churches/service";
import { listMinistriesQuery, listMinistryLeadersQuery, listMinistryPeopleQuery } from "@/features/ministries/schemas";
import {
    addMinistryPerson,
    createMinistry,
    deleteMinistry,
    listMinistries,
    listMinistryLeaders,
    listMinistryPeople,
    nameMinistryLeader,
    removeMinistryLeader,
} from "@/features/ministries/service";
import { can } from "@/lib/auth/permissions";
import { createUpload } from "@/features/uploads/service";
import { setAvatar } from "@/features/avatars/service";
import { getCurrentUser, inviteUser } from "@/features/users/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { ApiError } from "@/lib/api/errors";
import { type Actor, auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { uploadFile } from "@/lib/storage";
import { storedAt, storedFiles } from "@test/helpers/memory-storage";
import {
    actorFor,
    apiKeyActorFor,
    createChurchRow,
    deactivateChurchRow,
    deactivateLink,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    regularLogin,
    signedInLogin,
} from "@test/db/factories";
import { type RegisterPersonInput, listPersonsQuery, personCountsQuery, registerPersonSchema } from "./schemas";
import {
    countPersons,
    deleteOrphanPhotos,
    effectiveIdentities,
    effectiveIdentity,
    acceptInvitation,
    getInvitationByToken,
    getMyPerson,
    getPerson,
    cancelInvitation,
    declineInvitation,
    getPersonPhoto,
    listPersons,
    pageOfPersonsWithLogin,
    personIdOfLogin,
    registerPerson,
    sendInvitation,
    requestEmailChange,
    updateMyProfile,
    updatePerson,
} from "./service";

// Files go to an in-memory bucket
vi.mock("@/lib/storage", () => import("@test/helpers/memory-storage"));

/** Logins that have no Person: the rule "every login has exactly one Person" (ADR 0005) says there are none. */
async function loginsWithoutPerson() {
    const persons = await db.person.findMany({ where: { userId: { not: null } }, select: { userId: true } });
    return db.user.findMany({ where: { id: { notIn: persons.map(({ userId }) => userId!) } }, select: { email: true } });
}

describe("every login has one Person", () => {
    it("is created with the login whichever path creates it", async () => {
        const { actor } = await instanceAdministrator();
        // The Instance-level invitation
        const invited = await inviteUser(actor, { name: "Elisa", email: "elisa@example.com", role: "user" });
        // Created through Better Auth directly (the seed's admin, the admin plugin)
        await auth.api.createUser({ body: { name: "Gabi", email: "gabi@example.com", password: "a-long-password", role: "user" } });

        expect(await loginsWithoutPerson()).toEqual([]);
        expect(await db.person.count({ where: { userId: invited.id } })).toBe(1);
    });

    it("knows the login's Person, and treats a login without one as a bug", async () => {
        const { login } = await regularLogin();
        await expect(personIdOfLogin(login.id)).resolves.toBe(login.personId);
        await expect(personIdOfLogin("no-such-login")).rejects.toThrow(/has no Person/);
    });

    it("refuses identity columns on a login's Person, and a Person without login nor name", async () => {
        const { login } = await regularLogin();
        await expect(db.person.update({ where: { id: login.personId }, data: { name: "Copy" } })).rejects.toThrow();
        await expect(db.person.update({ where: { id: login.personId }, data: { email: "copy@example.com" } })).rejects.toThrow();
        await expect(db.person.create({ data: { phone: "+5511999990000" } })).rejects.toThrow();
        // Phone and birth date always live on the Person
        await expect(
            db.person.update({ where: { id: login.personId }, data: { phone: "+5511999990000", birthDate: new Date("1990-05-17") } }),
        ).resolves.toBeTruthy();
    });

    it("goes with the login when the account is deleted, with its Links", async () => {
        const church = await createChurchRow();
        const { login, actor } = await regularLogin();
        await linkLogin(login, church);

        await deleteAccount(actor, { confirmEmail: login.email });

        expect(await db.person.count({ where: { id: login.personId } })).toBe(0);
        expect(await db.link.count({ where: { churchId: church.id } })).toBe(0);
    });
});

describe("effective identity", () => {
    it("reads a login's Person from the login, and phone and birth date from the Person", async () => {
        const { login } = await regularLogin({ name: "Ana Souza", email: "ana@example.com" });
        await db.user.update({
            where: { id: login.id },
            data: { image: `/api/v1/users/${login.id}/avatar?v=42`, locale: "es-419", timeZone: "Africa/Nairobi" },
        });
        await db.person.update({ where: { id: login.personId }, data: { phone: "+5511999990000", birthDate: new Date("1990-05-17") } });

        expect(await effectiveIdentity(login.personId)).toEqual({
            personId: login.personId,
            userId: login.id,
            name: "Ana Souza",
            email: "ana@example.com",
            photo: `/api/v1/users/${login.id}/avatar?v=42`,
            // The version of the login's picture, for the Church's photo route
            photoVersion: "42",
            language: "es-419",
            receiveReminders: true,
            receiveEmail: true,
            receiveWhatsApp: null,
            timeZone: "Africa/Nairobi",
            phone: "+5511999990000",
            birthDate: new Date("1990-05-17"),
        });
    });

    it("reads a Person without a login from its own columns, with no time zone and the Church's language when null", async () => {
        const child = await db.person.create({ data: { name: "Davi", phone: "+5511988887777" } });
        const guest = await db.person.create({ data: { name: "Grace", email: "grace@example.com", language: "en" } });

        const identities = await effectiveIdentities([child.id, guest.id, "unknown"]);

        expect(identities.get(child.id)).toMatchObject({
            userId: null,
            name: "Davi",
            email: null,
            photo: null,
            photoVersion: null,
            language: null,
            timeZone: null,
            phone: "+5511988887777",
        });
        expect(identities.get(guest.id)).toMatchObject({ name: "Grace", email: "grace@example.com", language: "en" });
        expect(identities.has("unknown")).toBe(false);
    });

    it("pages Persons with a login by name, never matching the e-mail", async () => {
        const [bruno, ana, carla] = [
            await regularLogin({ name: "Bruno Lima", email: "zeta@example.com" }),
            await regularLogin({ name: "Ana Souza" }),
            await regularLogin({ name: "Carla Dias" }),
        ];
        const withoutLogin = await db.person.create({ data: { name: "Alice", phone: "+5511977776666" } });
        const ids = [bruno.login.personId, ana.login.personId, withoutLogin.id];

        const page = await pageOfPersonsWithLogin(ids, { page: 1, pageSize: 1 });
        expect(page.data.map(({ name }) => name)).toEqual(["Ana Souza"]);
        expect(page.pagination.total).toBe(2);
        expect((await pageOfPersonsWithLogin(ids, { page: 1, pageSize: 20, search: "zeta" })).data).toEqual([]);
        expect((await pageOfPersonsWithLogin(ids, { page: 1, pageSize: 20, search: "LIMA" })).data.map(({ personId }) => personId)).toEqual(
            [bruno.login.personId],
        );
        // Only the Persons asked for
        expect((await pageOfPersonsWithLogin(ids, { page: 1, pageSize: 20, search: carla.login.name })).data).toEqual([]);
    });
});

describe("getMyPerson", () => {
    it("gives the caller's Person id, phone and birth date as a calendar date", async () => {
        const { login, actor } = await regularLogin();
        expect(await getMyPerson(actor)).toEqual({ personId: login.personId, phone: null, birthDate: null });

        await db.person.update({ where: { id: login.personId }, data: { phone: "+254712345678", birthDate: new Date("2001-12-31") } });
        expect(await getMyPerson(actor)).toEqual({ personId: login.personId, phone: "+254712345678", birthDate: "2001-12-31" });
    });
});

// Registering and reading a Church's people (Persons and Links): the persons service is the seam.

/** A Church (Brazilian unless told otherwise) and one of its Church administrators, with their Church context. */
async function churchWithAdministrator(overrides: Parameters<typeof createChurchRow>[0] = {}) {
    const church = await createChurchRow(overrides);
    const admin = await regularLogin({ name: "Ana Admin" });
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

/** Expects the call to fail with this ApiError status and code, and returns the error. */
async function failure(call: Promise<unknown>, status: number, code: string): Promise<ApiError> {
    const error = await call.then(
        () => null,
        (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, code });
    return error as ApiError;
}

const register = (context: ChurchContext, input: Partial<RegisterPersonInput> & { name?: string } = {}) =>
    registerPerson(context, { name: "Davi Lima", phone: "+5511988887777", ...input });

describe("registerPerson", () => {
    it("registers a Person without a login with a name and a phone, normalised to E.164 from the Church's country", async () => {
        const { context } = await churchWithAdministrator();

        const davi = await registerPerson(context, { name: "  Davi Lima ", phone: "(11) 98888-7777" });

        expect(davi).toEqual({
            minor: false,
            guardian: null,
            removalDate: null,
            unavailabilityCount: 0,
            id: expect.any(String),
            name: "Davi Lima",
            photo: null,
            churchOffice: null,
            guest: false,
            guestFrom: null,
            active: true,
            phone: "+5511988887777",
            email: null,
            language: null,
            birthDate: null,
            hasLogin: false,
            receiveReminders: true,
            churchAdministrator: false,
            lastUsedAt: null,
            deactivatedAt: null,
            deactivationCause: null,
            invitation: null,
            consent: {
                state: "notRequested",
                sentAt: null,
                expiresAt: null,
                date: null,
                version: null,
                language: null,
                givenBy: null,
                channel: null,
            },
            notes: null,
            ministries: [],
            createdAt: expect.any(Date),
            updatedAt: expect.any(Date),
        });
        await expect(getPerson(context, davi.id)).resolves.toEqual(davi);
    });

    it("takes a phone of any country, typed international", async () => {
        const { context } = await churchWithAdministrator();
        expect((await register(context, { phone: "+254 712 345 678" })).phone).toBe("+254712345678");
    });

    it("refuses a Person with neither phone nor e-mail", async () => {
        const { context } = await churchWithAdministrator();
        await expect(register(context, { phone: undefined })).rejects.toMatchObject({ status: 400, code: "CONTACT_REQUIRED" });
        await expect(register(context, { phone: "  " })).rejects.toMatchObject({ status: 400, code: "CONTACT_REQUIRED" });
    });

    it("refuses an invalid phone number", async () => {
        const { context } = await churchWithAdministrator();
        await expect(register(context, { phone: "12345" })).rejects.toMatchObject({ status: 400, code: "PHONE_INVALID" });
        await expect(register(context, { phone: "+55 11 1234" })).rejects.toMatchObject({ status: 400, code: "PHONE_INVALID" });
    });

    it("keeps the e-mail lower-cased, and needs no phone then", async () => {
        const { context } = await churchWithAdministrator();
        const grace = await register(context, { name: "Grace", phone: undefined, email: "Grace@Example.COM" });
        expect(grace).toMatchObject({ email: "grace@example.com", phone: null });
        // The contract ignores surrounding spaces
        const noTranslation = ((key: string) => key) as never;
        const input = registerPersonSchema(noTranslation).parse({ name: "Ruth", email: " Ruth@Example.com " });
        expect((await registerPerson(context, input)).email).toBe("ruth@example.com");
    });

    describe("e-mail unique in the Church", () => {
        it("refuses an e-mail another Person of the Church has, naming who", async () => {
            const { church, context } = await churchWithAdministrator();
            await personWithoutLogin(church, { name: "Grace Hopper", email: "grace@example.com" });

            const error = await failure(register(context, { email: "GRACE@example.com" }), 409, "EMAIL_TAKEN");
            expect(error.details).toEqual({ name: "Grace Hopper", inactive: false, personId: expect.any(String) });
        });

        it("counts a login's own e-mail", async () => {
            const { church, context } = await churchWithAdministrator();
            const bruno = await regularLogin({ name: "Bruno Lima", email: "bruno@example.com" });
            await linkLogin(bruno.login, church);

            const error = await failure(register(context, { email: "bruno@example.com" }), 409, "EMAIL_TAKEN");
            expect(error.details).toMatchObject({ name: "Bruno Lima", inactive: false, personId: bruno.login.personId });
        });

        it("says when the other Person is inactive, with their id to reactivate them", async () => {
            const { church, context } = await churchWithAdministrator();
            const { person } = await personWithoutLogin(church, { name: "Grace", email: "grace@example.com", active: false });

            const error = await failure(register(context, { email: "grace@example.com" }), 409, "EMAIL_TAKEN");
            expect(error.details).toEqual({ name: "Grace", inactive: true, personId: person.id });
        });

        it("doesn't conflict with another Church's Persons, and gives no hint of a login elsewhere", async () => {
            const { context } = await churchWithAdministrator();
            const elsewhere = await createChurchRow();
            await personWithoutLogin(elsewhere, { email: "grace@example.com" });
            const login = await regularLogin({ name: "Carla Dias", email: "carla@example.com" });
            await linkLogin(login.login, elsewhere);

            expect(await register(context, { name: "Grace", email: "grace@example.com" })).toMatchObject({ email: "grace@example.com" });
            // A login in another Church: registered as any new e-mail, a Person of its own without a login
            const carla = await register(context, { name: "Carla", email: "carla@example.com", phone: undefined });
            expect(carla).toMatchObject({ name: "Carla", email: "carla@example.com", hasLogin: false });
            expect(carla.id).not.toBe(login.login.personId);
        });

        it("lets only one of two simultaneous registrations of an e-mail win", async () => {
            const { context } = await churchWithAdministrator();
            const results = await Promise.allSettled([
                register(context, { name: "Grace", email: "grace@example.com" }),
                register(context, { name: "Grace H.", email: "grace@example.com", phone: "+5511977776666" }),
            ]);
            expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
            expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "EMAIL_TAKEN" } });
        });
    });

    it("warns of a phone already used in the Church with the names found, and registers when confirmed", async () => {
        const { church, context } = await churchWithAdministrator();
        await personWithoutLogin(church, { name: "Marta Lima", phone: "+5511988887777" });
        await personWithoutLogin(church, { name: "José Lima", phone: "+5511988887777", active: false });
        await personWithoutLogin(await createChurchRow(), { name: "Elsewhere", phone: "+5511988887777" });

        const error = await failure(register(context, { name: "Davi Lima", phone: "11 98888-7777" }), 409, "POSSIBLE_DUPLICATE");
        expect(error.details).toEqual({ names: ["José Lima", "Marta Lima"] });

        const davi = await register(context, { name: "Davi Lima", phone: "11 98888-7777", confirmDuplicate: true });
        expect(davi).toMatchObject({ name: "Davi Lima", phone: "+5511988887777" });
    });

    it("refuses a birth date in the future or more than 120 years ago", async () => {
        const { context } = await churchWithAdministrator();
        const today = new Date().toISOString().slice(0, 10);
        const year = Number(today.slice(0, 4));
        const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

        await expect(register(context, { birthDate: tomorrow })).rejects.toMatchObject({ status: 400, code: "BIRTH_DATE_INVALID" });
        await expect(register(context, { birthDate: `${year - 121}-01-01` })).rejects.toMatchObject({
            status: 400,
            code: "BIRTH_DATE_INVALID",
        });
        expect((await register(context, { name: "Elder", birthDate: `${year - 119}-01-01`, confirmDuplicate: true })).birthDate).toBe(
            `${year - 119}-01-01`,
        );
    });

    it("follows the Church's language unless one is chosen", async () => {
        const { context } = await churchWithAdministrator();
        expect((await register(context, { language: null })).language).toBeNull();
        expect((await register(context, { name: "Grace", phone: "+254712345678", language: "en" })).language).toBe("en");
    });

    it("marks a Guest with where they come from, kept only with the mark", async () => {
        const { context } = await churchWithAdministrator();
        const guest = await register(context, { guest: true, guestFrom: " IASD Vila Mariana " });
        expect(guest).toMatchObject({ guest: true, guestFrom: "IASD Vila Mariana" });

        const plainLink = await register(context, { name: "Marta", phone: "+5511977776666", guestFrom: "Somewhere" });
        expect(plainLink).toMatchObject({ guest: false, guestFrom: null });
    });

    it("keeps church office and notes", async () => {
        const { context } = await churchWithAdministrator();
        const marta = await register(context, { churchOffice: "Deaconess", notes: "Prefers to be called by phone" });
        expect(marta).toMatchObject({ churchOffice: "Deaconess", notes: "Prefers to be called by phone" });
    });

    it("is for the Church's administrators only", async () => {
        const { church } = await churchWithAdministrator();
        const plainLink = await regularLogin();
        await linkLogin(plainLink.login, church);
        const instance = await instanceAdministrator();

        await expect(register(await resolveChurchContext(plainLink.actor, { id: church.id }))).rejects.toMatchObject({
            status: 403,
            code: "FORBIDDEN",
        });
        await expect(register(await resolveChurchContext(instance.actor, { id: church.id }))).rejects.toMatchObject({
            status: 403,
            code: "FORBIDDEN",
        });
    });

    it("is audited with the field names given, never their values", async () => {
        const { context, admin } = await churchWithAdministrator();
        const davi = await register(context, { email: "davi@example.com", guest: true, notes: "Secret note" });

        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: davi.id }));
        expect(data.map(({ action, user, metadata }) => ({ action, userId: user?.id, metadata }))).toEqual([
            { action: "person.create", userId: admin.login.id, metadata: { fields: ["name", "phone", "email", "guest", "notes"] } },
        ]);
        // What is stored: the viewer names the Person live, while they are one of the Church's
        expect(JSON.stringify(data.map(({ metadata }) => metadata))).not.toMatch(/Davi|davi@|Secret|\+55/);
    });

    it("tells the Church's webhooks, with the administrator's view without notes, naming the Person on the delivery", async () => {
        const { context } = await churchWithAdministrator();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["person.created"],
        });

        const davi = await register(context, { notes: "Secret note" });

        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        const { notes: _notes, removalDate: _removalDate, unavailabilityCount: _count, ...withoutNotes } = davi;
        expect(deliveries.map(({ eventType, payload }) => ({ eventType, data: (payload as { data: unknown }).data }))).toEqual([
            {
                eventType: "person.created",
                data: { ...withoutNotes, createdAt: davi.createdAt.toISOString(), updatedAt: davi.updatedAt.toISOString() },
            },
        ]);
        const [delivery] = await db.webhookDelivery.findMany({ where: { endpointId: endpoint.id }, select: { personId: true } });
        expect(delivery?.personId).toBe(davi.id);
    });
});

describe("webhook deliveries name their Person", () => {
    it("records the Person of every event naming one", async () => {
        const { church, context } = await churchWithAdministrator();
        const bruno = await regularLogin();
        await linkLogin(bruno.login, church);
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.created", "ministry.leader_added", "ministry.leader_removed"],
        });
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        await nameMinistryLeader(context, sound.id, { personId: bruno.login.personId });
        await removeMinistryLeader(context, sound.id, bruno.login.personId);

        const deliveries = await db.webhookDelivery.findMany({
            where: { endpointId: endpoint.id },
            select: { eventType: true, personId: true },
            orderBy: { createdAt: "asc" },
        });
        expect(deliveries).toEqual([
            { eventType: "ministry.created", personId: null },
            { eventType: "ministry.leader_added", personId: bruno.login.personId },
            { eventType: "ministry.leader_removed", personId: bruno.login.personId },
        ]);
    });
});

describe("listPersons", () => {
    it("lists the whole Church, with or without a login, by name, matching the name only", async () => {
        const { church, admin, context } = await churchWithAdministrator();
        const bruno = await regularLogin({ name: "Bruno Lima", email: "zeta@example.com" });
        await linkLogin(bruno.login, church);
        await personWithoutLogin(church, { name: "carla Dias", email: "carla@example.com" });
        await personWithoutLogin(await createChurchRow(), { name: "Other Church" });

        const all = await listPersons(context, listPersonsQuery.parse({}));
        expect(all.data.map(({ name, hasLogin }) => ({ name, hasLogin }))).toEqual([
            { name: "Ana Admin", hasLogin: true },
            { name: "Bruno Lima", hasLogin: true },
            { name: "carla Dias", hasLogin: false },
        ]);
        expect(all.data[0]).toMatchObject({ id: admin.login.personId, churchAdministrator: true });
        expect(all.pagination).toEqual({ page: 1, pageSize: 20, total: 3 });

        const search = async (text: string) =>
            (await listPersons(context, listPersonsQuery.parse({ search: text }))).data.map(({ name }) => name);
        expect(await search("LIMA")).toEqual(["Bruno Lima"]);
        expect(await search("DIAS")).toEqual(["carla Dias"]);
        expect(await search("zeta")).toEqual([]);
        expect(await search("carla@")).toEqual([]);
        expect(await search("100%")).toEqual([]);

        const page = await listPersons(context, listPersonsQuery.parse({ pageSize: 1, page: 2, sort: "name:desc" }));
        expect(page.data.map(({ name }) => name)).toEqual(["Bruno Lima"]);
    });

    it("shows the active by default, and filters Guests and the inactive, with counts per filter", async () => {
        const { church, context } = await churchWithAdministrator();
        await personWithoutLogin(church, { name: "Grace Guest", guest: true, guestFrom: "IASD Sul" });
        await personWithoutLogin(church, { name: "Gone Guest", guest: true, active: false });
        await personWithoutLogin(church, { name: "Gone Member", active: false });

        const names = async (filter?: string, search?: string) =>
            (await listPersons(context, listPersonsQuery.parse({ filter, search }))).data.map(({ name }) => name);
        expect(await names()).toEqual(["Ana Admin", "Grace Guest"]);
        expect(await names("guests")).toEqual(["Grace Guest"]);
        expect(await names("inactive")).toEqual(["Gone Guest", "Gone Member"]);

        expect(await countPersons(context, personCountsQuery.parse({}))).toEqual({
            active: 2,
            guests: 1,
            invitation: 0,
            "no-ministry": 2,
            "consent-pending": 2,
            "removal-scheduled": 0,
            inactive: 2,
        });
        expect(await countPersons(context, personCountsQuery.parse({ search: "gone" }))).toEqual({
            active: 0,
            guests: 0,
            invitation: 0,
            "no-ministry": 0,
            "consent-pending": 0,
            "removal-scheduled": 0,
            inactive: 2,
        });
    });

    it("lets the Instance administrator read every field but notes, and no one else without the role", async () => {
        const { church } = await churchWithAdministrator();
        const { person } = await personWithoutLogin(church, { name: "Marta", phone: "+5511988887777", notes: "Private" });
        const instance = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instance.actor, { id: church.id });

        const [first] = (await listPersons(instanceContext, listPersonsQuery.parse({ search: "Marta" }))).data;
        expect(first).toMatchObject({ name: "Marta", phone: "+5511988887777", hasLogin: false });
        expect(first).not.toHaveProperty("notes");
        expect(await getPerson(instanceContext, person.id)).not.toHaveProperty("notes");

        const plainLink = await regularLogin();
        await linkLogin(plainLink.login, church);
        const plainContext = await resolveChurchContext(plainLink.actor, { id: church.id });
        await expect(listPersons(plainContext, listPersonsQuery.parse({}))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        await expect(countPersons(plainContext, personCountsQuery.parse({}))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        await expect(getPerson(plainContext, person.id)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    });

    it("gives an API key exactly what its owner sees", async () => {
        const { church, admin } = await churchWithAdministrator();
        await personWithoutLogin(church, { name: "Marta", notes: "Private" });
        const keyContext = await resolveChurchContext(apiKeyActorFor(admin.login, ["read"]), { id: church.id });
        const sessionContext = await resolveChurchContext(actorFor(admin.login), { id: church.id });

        expect(await listPersons(keyContext, listPersonsQuery.parse({}))).toEqual(
            await listPersons(sessionContext, listPersonsQuery.parse({})),
        );
    });
});

describe("the Ministries of a Person", () => {
    /** A Church with its administrator Ana, Sound and Music, Bruno (a login) and Carla (no login). */
    async function churchWithMinistries() {
        const base = await churchWithAdministrator();
        const sound = await createMinistry(base.context, { name: "Sound", description: null, icon: "audio-lines", color: "slate" });
        const music = await createMinistry(base.context, { name: "Music", description: null, icon: "music", color: "violet" });
        const bruno = await regularLogin({ name: "Bruno Lima" });
        await linkLogin(bruno.login, base.church);
        const carla = await personWithoutLogin(base.church, { name: "Carla Dias", phone: "+5511987654321" });
        return { ...base, sound, music, bruno, carla };
    }

    it("shows the Ministries a Person serves in or leads, by name, with whether they lead each", async () => {
        const { context, admin, sound, music, bruno, carla } = await churchWithMinistries();
        await addMinistryPerson(context, sound.id, { personId: bruno.login.personId });
        await addMinistryPerson(context, music.id, { personId: bruno.login.personId });
        await nameMinistryLeader(context, music.id, { personId: bruno.login.personId });
        await addMinistryPerson(context, sound.id, { personId: carla.person.id });

        expect((await getPerson(context, bruno.login.personId)).ministries).toEqual([
            { id: music.id, name: "Music", color: "violet", serving: true, leader: true },
            { id: sound.id, name: "Sound", color: "slate", serving: true, leader: false },
        ]);
        // Leading does not imply serving
        await nameMinistryLeader(context, sound.id, { personId: admin.login.personId });
        expect((await getPerson(context, admin.login.personId)).ministries).toEqual([
            { id: sound.id, name: "Sound", color: "slate", serving: false, leader: true },
        ]);
        // A deleted Ministry is gone from everyone's
        await deleteMinistry(context, sound.id);
        expect((await getPerson(context, carla.person.id)).ministries).toEqual([]);
    });

    it('filters the list by Ministry and by "No Ministry", with its count', async () => {
        const { context, sound, music, bruno, carla } = await churchWithMinistries();
        await addMinistryPerson(context, sound.id, { personId: carla.person.id });
        await nameMinistryLeader(context, music.id, { personId: bruno.login.personId });

        const names = async (query: Record<string, string>) =>
            (await listPersons(context, listPersonsQuery.parse(query))).data.map(({ name }) => name);
        expect(await names({ ministryId: sound.id })).toEqual(["Carla Dias"]);
        expect(await names({ ministryId: music.id })).toEqual(["Bruno Lima"]);
        expect(await names({ filter: "no-ministry" })).toEqual(["Ana Admin"]);
        expect(await countPersons(context, personCountsQuery.parse({}))).toMatchObject({ active: 3, "no-ministry": 1 });
        expect(await countPersons(context, personCountsQuery.parse({ ministryId: sound.id }))).toMatchObject({
            active: 1,
            "no-ministry": 0,
        });
        // An inactive Person still serving shows under Inactive, not under the Ministry's active people
        await updatePerson(context, carla.person.id, { active: false });
        expect(await names({ ministryId: sound.id })).toEqual([]);
        expect(await names({ ministryId: sound.id, filter: "inactive" })).toEqual(["Carla Dias"]);
    });

    it("are picked while registering: each added as from the Ministry, audited and sent as `ministry.person_added`", async () => {
        const { context, sound, music } = await churchWithMinistries();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.person_added"],
        });

        const davi = await registerPerson(context, {
            name: "Davi Rocha",
            phone: "+5511911112222",
            ministryIds: [sound.id, music.id, sound.id],
        });

        expect(davi.ministries.map(({ name }) => name)).toEqual(["Music", "Sound"]);
        expect((await listMinistryPeople(context, sound.id, listMinistryPeopleQuery.parse({}))).data.map(({ name }) => name)).toEqual([
            "Davi Rocha",
        ]);
        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: davi.id }));
        expect(entries.filter(({ action }) => action === "ministry.person-add").map(({ metadata }) => metadata)).toEqual(
            expect.arrayContaining([{ ministryId: sound.id }, { ministryId: music.id }]),
        );
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(deliveries).toHaveLength(2);
    });

    it("refuses a Ministry that isn't one of the Church's, registering no one", async () => {
        const { context, sound } = await churchWithMinistries();
        const other = await churchWithAdministrator();
        const elsewhere = await createMinistry(other.context, { name: "Elsewhere", description: null, icon: "users", color: "red" });
        await deleteMinistry(context, sound.id);

        for (const ministryId of [elsewhere.id, sound.id, "unknown"]) {
            await failure(
                registerPerson(context, { name: "Davi Rocha", phone: "+5511911112222", ministryIds: [ministryId] }),
                404,
                "MINISTRY_NOT_FOUND",
            );
        }
        expect((await listPersons(context, listPersonsQuery.parse({ search: "Davi" }))).data).toEqual([]);
    });
});

describe("getPerson", () => {
    it("reads a Person of this Church only", async () => {
        const { context } = await churchWithAdministrator();
        const { person } = await personWithoutLogin(await createChurchRow(), { name: "Elsewhere" });

        await expect(getPerson(context, person.id)).rejects.toMatchObject({ status: 404, code: "PERSON_NOT_FOUND" });
        await expect(getPerson(context, "no-such-person")).rejects.toMatchObject({ status: 404, code: "PERSON_NOT_FOUND" });
    });

    it("reads a login's Person through its login, with phone and birth date from the Person", async () => {
        const { church, context } = await churchWithAdministrator();
        const bruno = await regularLogin({ name: "Bruno Lima", email: "bruno@example.com" });
        await linkLogin(bruno.login, church);
        await db.person.update({
            where: { id: bruno.login.personId },
            data: { phone: "+5511977776666", birthDate: new Date("1990-05-17") },
        });

        expect(await getPerson(context, bruno.login.personId)).toMatchObject({
            name: "Bruno Lima",
            email: "bruno@example.com",
            phone: "+5511977776666",
            birthDate: "1990-05-17",
            hasLogin: true,
            churchAdministrator: false,
        });
    });
});

// A Ministry leader's People: the whole Church by name and photo, contacts only of their Ministries' people.

describe("a Ministry leader's People", () => {
    /**
     * A Church with its administrator Ana; Lia leads Sound (where Carla serves and Bruno co-leads) and Music is someone
     * else's (Davi serves there); Eva serves nowhere.
     */
    async function churchWithLeader() {
        const base = await churchWithAdministrator();
        const sound = await createMinistry(base.context, { name: "Sound", description: null, icon: "audio-lines", color: "slate" });
        const music = await createMinistry(base.context, { name: "Music", description: null, icon: "music", color: "violet" });
        const lia = await regularLogin({ name: "Lia Leader", email: "lia@example.com" });
        await linkLogin(lia.login, base.church);
        await nameMinistryLeader(base.context, sound.id, { personId: lia.login.personId });
        const bruno = await regularLogin({ name: "Bruno Lima", email: "bruno@example.com" });
        await linkLogin(bruno.login, base.church);
        await nameMinistryLeader(base.context, sound.id, { personId: bruno.login.personId });
        const carla = await personWithoutLogin(base.church, { name: "Carla Dias", phone: "+5511987654321", notes: "Private" });
        await addMinistryPerson(base.context, sound.id, { personId: carla.person.id });
        const davi = await personWithoutLogin(base.church, { name: "Davi Music", email: "davi@example.com", churchOffice: "Deacon" });
        await addMinistryPerson(base.context, music.id, { personId: davi.person.id });
        const eva = await personWithoutLogin(base.church, {
            name: "Eva Guest",
            phone: "+5511911112222",
            guest: true,
            guestFrom: "IASD Sul",
        });
        const leaderContext = await resolveChurchContext(lia.actor, { id: base.church.id });
        return { ...base, sound, music, lia, bruno, carla, davi, eva, leaderContext };
    }

    it("makes leading a Ministry not deleted a Church role that sees and registers people, never manages them", async () => {
        const { context, sound, lia, leaderContext } = await churchWithLeader();
        expect(leaderContext.churchRoles).toContain("ministryLeader");
        expect(can(leaderContext, "church:people")).toBe(true);
        expect(can(leaderContext, "church:register-people")).toBe(true);
        expect(can(leaderContext, "church:manage-people")).toBe(false);
        expect(can(leaderContext, "church:people-details")).toBe(false);

        // Leading one Ministry says nothing about the others
        const music = (await listMinistries(leaderContext, listMinistriesQuery.parse({}))).data.find(({ name }) => name === "Music");
        expect(music).toMatchObject({ leading: false, canManagePeople: false, canManageLeaders: false });

        await deleteMinistry(context, sound.id);
        const after = await resolveChurchContext(lia.actor, { id: context.church.id });
        expect(after.churchRoles).not.toContain("ministryLeader");
        await expect(listPersons(after, listPersonsQuery.parse({}))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    });

    it("sees the whole Church by name and photo with church office and Guest, and contacts only of their Ministries' people and themselves", async () => {
        const { leaderContext, lia, bruno, carla, davi, eva } = await churchWithLeader();

        const { data } = await listPersons(leaderContext, listPersonsQuery.parse({}));
        expect(data.map(({ name }) => name)).toEqual(["Ana Admin", "Bruno Lima", "Carla Dias", "Davi Music", "Eva Guest", "Lia Leader"]);
        const byName = new Map(data.map((person) => [person.name, person]));
        // Never birth date, login state, administrator role, last used, Invitation or notes: omitted, not null
        for (const person of data)
            for (const field of ["birthDate", "hasLogin", "churchAdministrator", "lastUsedAt", "invitation", "notes"])
                expect(person, `${person.name}.${field}`).not.toHaveProperty(field);
        // Their Ministry's people (serving or co-leading) and themselves: with contacts
        expect(byName.get("Carla Dias")).toMatchObject({ phone: "+5511987654321", email: null, language: null });
        expect(byName.get("Bruno Lima")).toMatchObject({ email: "bruno@example.com" });
        expect(byName.get("Lia Leader")).toMatchObject({ email: "lia@example.com" });
        // The rest: name, photo, church office, Guest and Ministries, no contacts
        expect(byName.get("Davi Music")).toEqual({
            minor: false,
            id: davi.person.id,
            name: "Davi Music",
            photo: null,
            churchOffice: "Deacon",
            guest: false,
            guestFrom: null,
            active: true,
            ministries: [expect.objectContaining({ name: "Music", serving: true })],
            createdAt: expect.any(Date),
            updatedAt: expect.any(Date),
        });
        expect(byName.get("Eva Guest")).toMatchObject({ guest: true, guestFrom: "IASD Sul" });
        expect(byName.get("Eva Guest")).not.toHaveProperty("phone");
        // A Person's read is the same view
        expect(await getPerson(leaderContext, eva.person.id)).toEqual(byName.get("Eva Guest"));
        expect(await getPerson(leaderContext, carla.person.id)).toEqual(byName.get("Carla Dias"));
        expect(await getPerson(leaderContext, lia.login.personId)).toEqual(byName.get("Lia Leader"));
        expect(await getPerson(leaderContext, bruno.login.personId)).toEqual(byName.get("Bruno Lima"));
    });

    it("sees inactive people only from the Ministries they lead, and only the filters they may use", async () => {
        const { context, leaderContext, carla, davi } = await churchWithLeader();
        await updatePerson(context, carla.person.id, { active: false });
        await updatePerson(context, davi.person.id, { active: false });

        const names = async (filter: string) =>
            (await listPersons(leaderContext, listPersonsQuery.parse({ filter }))).data.map(({ name }) => name);
        expect(await names("inactive")).toEqual(["Carla Dias"]);
        expect(await getPerson(leaderContext, carla.person.id)).toMatchObject({ active: false, phone: "+5511987654321" });
        await expect(getPerson(leaderContext, davi.person.id)).rejects.toMatchObject({ status: 404, code: "PERSON_NOT_FOUND" });
        // No "Login invitation" filter: they don't read Invitations
        expect(await countPersons(leaderContext, personCountsQuery.parse({}))).toEqual({
            active: 4,
            "consent-pending": 2,
            guests: 1,
            "no-ministry": 2,
            inactive: 1,
        });
        await expect(names("invitation")).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    });

    it("registers a newcomer into at least one of the Ministries they lead, never others, and edits nothing", async () => {
        const { leaderContext, sound, music } = await churchWithLeader();

        await failure(register(leaderContext), 400, "MINISTRY_REQUIRED");
        await failure(register(leaderContext, { ministryIds: [music.id] }), 403, "FORBIDDEN");
        await failure(register(leaderContext, { ministryIds: [sound.id, music.id] }), 403, "FORBIDDEN");
        await failure(register(leaderContext, { ministryIds: [sound.id], churchOffice: "Elder" }), 403, "FORBIDDEN");
        await failure(register(leaderContext, { ministryIds: [sound.id], churchOffice: "" }), 403, "FORBIDDEN");
        await failure(register(leaderContext, { ministryIds: [sound.id], notes: "Private" }), 403, "FORBIDDEN");
        await failure(register(leaderContext, { ministryIds: [sound.id], email: "new@example.com", invite: true }), 403, "FORBIDDEN");

        const newcomer = await register(leaderContext, {
            name: "Nina New",
            ministryIds: [sound.id],
            birthDate: "2000-01-31",
            guest: true,
            guestFrom: "IASD Norte",
        });
        // In their Ministry: its contacts stay theirs to see, its birth date not
        expect(newcomer).toMatchObject({ name: "Nina New", phone: "+5511988887777", guest: true, guestFrom: "IASD Norte" });
        expect(newcomer).not.toHaveProperty("birthDate");
        expect(newcomer.ministries).toEqual([expect.objectContaining({ id: sound.id, serving: true })]);

        await failure(updatePerson(leaderContext, newcomer.id, { name: "Nina" }), 403, "FORBIDDEN");
        await failure(updatePerson(leaderContext, newcomer.id, { active: false }), 403, "FORBIDDEN");
    });

    it("gives a leader's API key exactly what the leader sees", async () => {
        const { church, lia, leaderContext } = await churchWithLeader();
        const keyContext = await resolveChurchContext(apiKeyActorFor(lia.login, ["read"]), { id: church.id });

        expect(await listPersons(keyContext, listPersonsQuery.parse({}))).toEqual(
            await listPersons(leaderContext, listPersonsQuery.parse({})),
        );
        expect(await countPersons(keyContext, personCountsQuery.parse({}))).toEqual(
            await countPersons(leaderContext, personCountsQuery.parse({})),
        );
    });
});

// Editing a Person: every field of a Person without a login, only the Link fields of a login's Person.

describe("updatePerson", () => {
    it("edits every field of a Person without a login, with the registration's rules", async () => {
        const { context } = await churchWithAdministrator();
        const davi = await register(context, { email: "davi@example.com" });

        const edited = await updatePerson(context, davi.id, {
            name: " Davi Lima Souza ",
            phone: "(11) 97777-6666",
            email: "DAVI.SOUZA@example.com",
            birthDate: "1990-05-17",
            language: "en",
            guest: true,
            guestFrom: " IASD Vila Mariana ",
            churchOffice: "Deacon",
            notes: "Prefers WhatsApp",
        });

        expect(edited).toMatchObject({
            id: davi.id,
            name: "Davi Lima Souza",
            phone: "+5511977776666",
            email: "davi.souza@example.com",
            birthDate: "1990-05-17",
            language: "en",
            guest: true,
            guestFrom: "IASD Vila Mariana",
            churchOffice: "Deacon",
            notes: "Prefers WhatsApp",
        });
        expect(await getPerson(context, davi.id)).toEqual(edited);
    });

    it("changes only the fields sent, and null clears one", async () => {
        const { context } = await churchWithAdministrator();
        const davi = await register(context, { email: "davi@example.com", churchOffice: "Deacon", birthDate: "1990-05-17" });

        const edited = await updatePerson(context, davi.id, { phone: null, churchOffice: null, birthDate: null });

        expect(edited).toMatchObject({ name: "Davi Lima", phone: null, email: "davi@example.com", churchOffice: null, birthDate: null });
    });

    it("keeps at least one contact, and refuses what registration refuses", async () => {
        const { context } = await churchWithAdministrator();
        const davi = await register(context, { email: "davi@example.com" });

        await failure(updatePerson(context, davi.id, { phone: null, email: null }), 400, "CONTACT_REQUIRED");
        await failure(updatePerson(context, davi.id, { phone: "123" }), 400, "PHONE_INVALID");
        await failure(updatePerson(context, davi.id, { name: "  " }), 400, "PERSON_NAME_REQUIRED");
        await failure(updatePerson(context, davi.id, { birthDate: "2999-01-01" }), 400, "BIRTH_DATE_INVALID");
        expect(await getPerson(context, davi.id)).toEqual(davi);
    });

    it("keeps the e-mail unique in the Church, the Person's own excepted", async () => {
        const { church, context } = await churchWithAdministrator();
        await personWithoutLogin(church, { name: "Grace Hopper", email: "grace@example.com" });
        const davi = await register(context, { email: "davi@example.com" });

        const error = await failure(updatePerson(context, davi.id, { email: "Grace@example.com" }), 409, "EMAIL_TAKEN");
        expect(error.details).toMatchObject({ name: "Grace Hopper", inactive: false });
        // Its own e-mail, sent again, is no conflict
        expect(await updatePerson(context, davi.id, { email: "DAVI@example.com", name: "Davi" })).toMatchObject({ name: "Davi" });
    });

    it("warns of a new phone already used in the Church, and saves when confirmed", async () => {
        const { church, context } = await churchWithAdministrator();
        await personWithoutLogin(church, { name: "Marta Lima", phone: "+5511977776666" });
        const davi = await register(context);

        const error = await failure(updatePerson(context, davi.id, { phone: "11 97777-6666" }), 409, "POSSIBLE_DUPLICATE");
        expect(error.details).toEqual({ names: ["Marta Lima"] });
        expect(await updatePerson(context, davi.id, { phone: "11 97777-6666", confirmDuplicate: true })).toMatchObject({
            phone: "+5511977776666",
        });
        // Their own phone kept: no warning
        expect(await updatePerson(context, davi.id, { phone: "+5511977776666", churchOffice: "Deacon" })).toMatchObject({
            churchOffice: "Deacon",
        });
    });

    it("clears where a Guest comes from when the mark is turned off", async () => {
        const { context } = await churchWithAdministrator();
        const guest = await register(context, { guest: true, guestFrom: "IASD Vila Mariana" });

        expect(await updatePerson(context, guest.id, { churchOffice: "Singer" })).toMatchObject({ guestFrom: "IASD Vila Mariana" });
        expect(await updatePerson(context, guest.id, { guest: false })).toMatchObject({ guest: false, guestFrom: null });
        expect(await updatePerson(context, guest.id, { guestFrom: "Somewhere" })).toMatchObject({ guest: false, guestFrom: null });
    });

    describe("a Person with a login", () => {
        async function withLogin() {
            const setup = await churchWithAdministrator();
            const bruno = await regularLogin({ name: "Bruno Lima", email: "bruno@example.com" });
            await linkLogin(bruno.login, setup.church);
            return { ...setup, personId: bruno.login.personId };
        }

        it("edits only church office, notes and the Guest mark", async () => {
            const { context, personId } = await withLogin();

            const edited = await updatePerson(context, personId, {
                churchOffice: "Elder",
                notes: "Leads the choir",
                guest: true,
                guestFrom: "IASD Centro",
            });

            expect(edited).toMatchObject({
                name: "Bruno Lima",
                email: "bruno@example.com",
                hasLogin: true,
                churchOffice: "Elder",
                notes: "Leads the choir",
                guest: true,
                guestFrom: "IASD Centro",
            });
        });

        it("refuses the identity fields: name and contacts are the person's own", async () => {
            const { context, personId } = await withLogin();

            for (const input of [
                { name: "Bruno" },
                { email: "b@example.com" },
                { phone: "+5511977776666" },
                { phone: null },
                { birthDate: "1990-05-17" },
                { language: "en" as const },
            ]) {
                await failure(updatePerson(context, personId, { churchOffice: "Elder", ...input }), 409, "PERSON_HAS_LOGIN");
            }
            expect((await getPerson(context, personId)).churchOffice).toBeNull();
        });
    });

    describe("concurrency", () => {
        it("refuses a stale version of the Person or of its Link in this Church", async () => {
            const { context } = await churchWithAdministrator();
            const davi = await register(context);

            const edited = await updatePerson(context, davi.id, { churchOffice: "Deacon" }, davi.updatedAt);
            expect(edited.updatedAt.getTime()).toBeGreaterThan(davi.updatedAt.getTime());
            // A Link change makes the old version stale…
            await failure(updatePerson(context, davi.id, { name: "Davi L." }, davi.updatedAt), 412, "STALE_RESOURCE");
            // …and so does an identity change
            const renamed = await updatePerson(context, davi.id, { name: "Davi L." }, edited.updatedAt);
            await failure(updatePerson(context, davi.id, { churchOffice: "Elder" }, edited.updatedAt), 412, "STALE_RESOURCE");
            expect(await updatePerson(context, davi.id, { churchOffice: "Elder" }, renamed.updatedAt)).toMatchObject({
                churchOffice: "Elder",
            });
        });

        it("lets only one of two simultaneous edits of the same version win", async () => {
            const { context } = await churchWithAdministrator();
            const davi = await register(context);

            const results = await Promise.allSettled([
                updatePerson(context, davi.id, { churchOffice: "Deacon" }, davi.updatedAt),
                updatePerson(context, davi.id, { name: "Davi L." }, davi.updatedAt),
            ]);
            expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
            expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "STALE_RESOURCE" } });
        });
    });

    it("is for the Church's administrators only, and for the Church's own people", async () => {
        const { church, context } = await churchWithAdministrator();
        const davi = await register(context);
        const plainLink = await regularLogin();
        await linkLogin(plainLink.login, church);
        const instance = await instanceAdministrator();
        const { person: elsewhere } = await personWithoutLogin(await createChurchRow());

        for (const actor of [plainLink.actor, instance.actor]) {
            await failure(
                updatePerson(await resolveChurchContext(actor, { id: church.id }), davi.id, { churchOffice: "Elder" }),
                403,
                "FORBIDDEN",
            );
        }
        await failure(updatePerson(context, elsewhere.id, { churchOffice: "Elder" }), 404, "PERSON_NOT_FOUND");
        expect((await getPerson(context, davi.id)).churchOffice).toBeNull();
    });

    it("is audited with the changed field names, never their values", async () => {
        const { context, admin } = await churchWithAdministrator();
        const davi = await register(context, { email: "davi@example.com", guest: true, guestFrom: "IASD Centro" });

        await updatePerson(context, davi.id, { name: "Davi Souza", email: "davi@example.com", guest: false, notes: "Secret note" });

        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: davi.id, action: "person.update" }));
        expect(data.map(({ action, user, metadata }) => ({ action, userId: user?.id, metadata }))).toEqual([
            { action: "person.update", userId: admin.login.id, metadata: { fields: ["name", "guest", "guestFrom", "notes"] } },
        ]);
        // What is stored: the viewer names the Person live, while they are one of the Church's
        expect(JSON.stringify(data.map(({ metadata }) => metadata))).not.toMatch(/Davi|davi@|Secret|IASD/);
    });

    it("tells the Church's webhooks, without notes, and changes nothing when nothing changed", async () => {
        const { context } = await churchWithAdministrator();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["person.updated"],
        });
        const davi = await register(context);

        const edited = await updatePerson(context, davi.id, { churchOffice: "Deacon", notes: "Secret note" });
        const unchanged = await updatePerson(context, davi.id, { churchOffice: "Deacon" }, edited.updatedAt);

        expect(unchanged.updatedAt).toEqual(edited.updatedAt);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        const { notes: _notes, removalDate: _removalDate, unavailabilityCount: _count, ...withoutNotes } = edited;
        expect(deliveries.map(({ eventType, payload }) => ({ eventType, data: (payload as { data: unknown }).data }))).toEqual([
            {
                eventType: "person.updated",
                data: { ...withoutNotes, createdAt: edited.createdAt.toISOString(), updatedAt: edited.updatedAt.toISOString() },
            },
        ]);
        const [delivery] = await db.webhookDelivery.findMany({ where: { endpointId: endpoint.id }, select: { personId: true } });
        expect(delivery?.personId).toBe(davi.id);
    });
});

// Deactivating, reactivating and the Church administrator role, through `updatePerson`.

describe("deactivating and reactivating", () => {
    async function withLeader() {
        const setup = await churchWithAdministrator();
        const bruno = await regularLogin({ name: "Bruno Lima" });
        const link = await linkLogin(bruno.login, setup.church, { churchAdministrator: true });
        const sound = await createMinistry(setup.context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        await nameMinistryLeader(setup.context, sound.id, { personId: bruno.login.personId });
        return { ...setup, bruno, link, sound };
    }

    it("drops the Church administrator role and every leadership, keeping everything else; the login loses that Church only", async () => {
        const { church, context, bruno, sound } = await withLeader();
        const other = await createChurchRow();
        await linkLogin(bruno.login, other);
        await updatePerson(context, bruno.login.personId, { churchOffice: "Elder" });

        const deactivated = await updatePerson(context, bruno.login.personId, { active: false });

        expect(deactivated).toMatchObject({ active: false, churchAdministrator: false, churchOffice: "Elder", name: "Bruno Lima" });
        const { data: leaders } = await listMinistryLeaders(context, sound.id, listMinistryLeadersQuery.parse({}));
        expect(leaders).toEqual([]);
        await failure(resolveChurchContext(bruno.actor, { id: church.id }), 404, "CHURCH_NOT_FOUND");
        await expect(resolveChurchContext(bruno.actor, { id: other.id })).resolves.toMatchObject({ link: expect.anything() });
    });

    it("works for a Person without a login, and reactivating restores no role and no leadership", async () => {
        const { context, bruno, sound } = await withLeader();
        const davi = await register(context);

        expect(await updatePerson(context, davi.id, { active: false })).toMatchObject({ active: false });
        expect(await updatePerson(context, davi.id, { active: true })).toMatchObject({ active: true });

        await updatePerson(context, bruno.login.personId, { active: false });
        const reactivated = await updatePerson(context, bruno.login.personId, { active: true });
        expect(reactivated).toMatchObject({ active: true, churchAdministrator: false });
        const { data: leaders } = await listMinistryLeaders(context, sound.id, listMinistryLeadersQuery.parse({}));
        expect(leaders).toEqual([]);
    });

    it("records when and why a deactivation happened; reactivating clears both and a later deactivation starts over", async () => {
        const { context } = await churchWithAdministrator();
        const davi = await register(context);
        expect(await getPerson(context, davi.id)).toMatchObject({ deactivatedAt: null, deactivationCause: null });

        const before = Date.now();
        const first = await updatePerson(context, davi.id, { active: false });
        expect(first).toMatchObject({ active: false, deactivationCause: "administrator" });
        expect(first.deactivatedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);

        // An edit of something else keeps the date
        expect((await updatePerson(context, davi.id, { churchOffice: "Elder" })).deactivatedAt).toEqual(first.deactivatedAt);

        expect(await updatePerson(context, davi.id, { active: true })).toMatchObject({ deactivatedAt: null, deactivationCause: null });
        const again = await updatePerson(context, davi.id, { active: false });
        expect(again).toMatchObject({ deactivationCause: "administrator" });
        expect(again.deactivatedAt!.getTime()).toBeGreaterThan(first.deactivatedAt!.getTime());
    });

    it("shows the deactivation date and cause to the Church's administrators, the Instance administrator and webhooks only", async () => {
        const { church, context } = await churchWithAdministrator();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["person.deactivated"],
        });
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        const lia = await regularLogin({ name: "Lia Leader" });
        await linkLogin(lia.login, church);
        await nameMinistryLeader(context, sound.id, { personId: lia.login.personId });
        const davi = await register(context, { ministryIds: [sound.id] });
        const deactivated = await updatePerson(context, davi.id, { active: false });

        const instance = await resolveChurchContext((await instanceAdministrator()).actor, { id: church.id });
        expect(await getPerson(instance, davi.id)).toMatchObject({
            deactivatedAt: deactivated.deactivatedAt,
            deactivationCause: "administrator",
        });
        // A leader reaches them from their Ministry, without when or why
        const leader = await getPerson(await resolveChurchContext(lia.actor, { id: church.id }), davi.id);
        expect(leader).toMatchObject({ active: false });
        expect(leader).not.toHaveProperty("deactivatedAt");
        expect(leader).not.toHaveProperty("deactivationCause");

        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(deliveries[0]!.payload).toMatchObject({
            data: { id: davi.id, deactivatedAt: deactivated.deactivatedAt!.toISOString(), deactivationCause: "administrator" },
        });
    });

    it("records the date and cause in the database consistently: both or neither, and a known cause", async () => {
        const { church } = await churchWithAdministrator();
        const { link } = await personWithoutLogin(church);

        await expect(db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date() } })).rejects.toThrow();
        await expect(db.link.update({ where: { id: link.id }, data: { deactivationCause: "administrator" } })).rejects.toThrow();
        await expect(
            db.link.update({ where: { id: link.id }, data: { active: false, deactivatedAt: new Date(), deactivationCause: "bored" } }),
        ).rejects.toThrow();
    });

    it("refuses deactivating the Church's last active administrator", async () => {
        const { context, admin } = await churchWithAdministrator();

        await failure(updatePerson(context, admin.login.personId, { active: false }), 409, "LAST_CHURCH_ADMINISTRATOR");
        expect(await getPerson(context, admin.login.personId)).toMatchObject({ active: true, churchAdministrator: true });
    });

    it("is for the Church's administrators only, not the Instance administrator until named", async () => {
        const { church, context } = await churchWithAdministrator();
        const davi = await register(context);
        const instance = await instanceAdministrator();

        await failure(
            updatePerson(await resolveChurchContext(instance.actor, { id: church.id }), davi.id, { active: false }),
            403,
            "FORBIDDEN",
        );
        expect(await getPerson(context, davi.id)).toMatchObject({ active: true });
    });

    it("is audited and tells the Church's webhooks, each ended leadership included", async () => {
        const { context, admin, bruno, sound } = await withLeader();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["person.deactivated", "person.reactivated", "ministry.leader_removed", "church.administrator_removed"],
        });
        const personId = bruno.login.personId;

        await updatePerson(context, personId, { active: false });
        const reactivated = await updatePerson(context, personId, { active: true });

        const { data: entries } = await listChurchAuditLogs(
            context,
            listAuditLogsQuery.parse({ entityId: personId, sort: "createdAt:asc", action: "person." }),
        );
        expect(entries.map(({ action, user }) => ({ action, userId: user?.id }))).toEqual([
            { action: "person.deactivate", userId: admin.login.id },
            { action: "person.reactivate", userId: admin.login.id },
        ]);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        const events = deliveries.map(({ eventType, payload }) => ({
            eventType,
            data: (payload as { data: Record<string, unknown> }).data,
        }));
        // The dropped role is part of the deactivation, not an event of its own
        expect(events.map(({ eventType }) => eventType).sort()).toEqual([
            "ministry.leader_removed",
            "person.deactivated",
            "person.reactivated",
        ]);
        expect(events.find(({ eventType }) => eventType === "ministry.leader_removed")?.data).toMatchObject({
            ministryId: sound.id,
            leader: { personId },
        });
        expect(events.find(({ eventType }) => eventType === "person.reactivated")?.data).toMatchObject({
            id: personId,
            active: true,
            updatedAt: reactivated.updatedAt.toISOString(),
        });
    });
});

describe("the Church administrator role", () => {
    async function withBruno() {
        const setup = await churchWithAdministrator();
        const bruno = await regularLogin({ name: "Bruno Lima" });
        await linkLogin(bruno.login, setup.church);
        return { ...setup, bruno, personId: bruno.login.personId };
    }

    it("is given to and removed from a Person with a login", async () => {
        const { church, context, bruno, personId } = await withBruno();

        expect(await updatePerson(context, personId, { churchAdministrator: true })).toMatchObject({ churchAdministrator: true });
        expect(can(await resolveChurchContext(bruno.actor, { id: church.id }), "church:administer")).toBe(true);
        expect(await updatePerson(context, personId, { churchAdministrator: false })).toMatchObject({ churchAdministrator: false });
    });

    it("needs a login and an active Link", async () => {
        const { context, personId } = await withBruno();
        const davi = await register(context);

        await failure(updatePerson(context, davi.id, { churchAdministrator: true }), 409, "PERSON_WITHOUT_LOGIN");
        await updatePerson(context, personId, { active: false });
        await failure(updatePerson(context, personId, { churchAdministrator: true }), 409, "PERSON_INACTIVE");
        await failure(updatePerson(context, personId, { active: false, churchAdministrator: true }), 409, "PERSON_INACTIVE");
        // Reactivating and naming in one request
        expect(await updatePerson(context, personId, { active: true, churchAdministrator: true })).toMatchObject({
            active: true,
            churchAdministrator: true,
        });
    });

    it("is never removed from the Church's last active administrator", async () => {
        const { context, admin } = await churchWithAdministrator();

        await failure(updatePerson(context, admin.login.personId, { churchAdministrator: false }), 409, "LAST_CHURCH_ADMINISTRATOR");
        expect(await getPerson(context, admin.login.personId)).toMatchObject({ churchAdministrator: true });
    });

    it("lets only one of two administrators removing each other win", async () => {
        const { church, context, admin, bruno, personId } = await withBruno();
        await updatePerson(context, personId, { churchAdministrator: true });
        const brunoContext = await resolveChurchContext(bruno.actor, { id: church.id });

        const results = await Promise.allSettled([
            updatePerson(context, personId, { churchAdministrator: false }),
            updatePerson(brunoContext, admin.login.personId, { churchAdministrator: false }),
        ]);
        expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
        expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "LAST_CHURCH_ADMINISTRATOR" } });
    });

    it("is audited and tells the Church's webhooks with the Person", async () => {
        const { context, admin, personId } = await withBruno();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["church.administrator_added", "church.administrator_removed"],
        });

        await updatePerson(context, personId, { churchAdministrator: true });
        await updatePerson(context, personId, { churchAdministrator: false });

        const { data: entries } = await listChurchAuditLogs(
            context,
            listAuditLogsQuery.parse({ entityId: personId, sort: "createdAt:asc", action: "church." }),
        );
        expect(entries.map(({ action, entity, user }) => ({ action, entity, userId: user?.id }))).toEqual([
            { action: "church.administrator-add", entity: "person", userId: admin.login.id },
            { action: "church.administrator-remove", entity: "person", userId: admin.login.id },
        ]);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        // Newest first
        expect(
            deliveries.map(({ eventType, payload }) => ({ eventType, data: (payload as { data: Record<string, unknown> }).data })),
        ).toEqual([
            { eventType: "church.administrator_removed", data: expect.objectContaining({ id: personId, churchAdministrator: false }) },
            { eventType: "church.administrator_added", data: expect.objectContaining({ id: personId, churchAdministrator: true }) },
        ]);
        expect(deliveries.every(({ payload }) => !("notes" in (payload as { data: object }).data))).toBe(true);
    });

    describe("the Instance administrator naming themselves", () => {
        it("ties them to the Church as its administrator with the PATCH on their own Person", async () => {
            const { church } = await churchWithAdministrator();
            const instance = await instanceAdministrator({ name: "Iris Instance" });
            const endpointContext = await resolveChurchContext(instance.actor, { id: church.id });

            const named = await updatePerson(endpointContext, instance.login.personId, { churchAdministrator: true });

            expect(named).toMatchObject({ id: instance.login.personId, name: "Iris Instance", active: true, churchAdministrator: true });
            const context = await resolveChurchContext(instance.actor, { id: church.id });
            expect(can(context, "church:administer")).toBe(true);
            const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "church." }));
            expect(entries.map(({ action, entity, entityId }) => ({ action, entity, entityId }))).toEqual([
                { action: "church.administrator-self-name", entity: "person", entityId: instance.login.personId },
            ]);
        });

        it("rescues a Church whose administrators deactivated them, reactivating their Link", async () => {
            const { church, context } = await churchWithAdministrator();
            const instance = await instanceAdministrator();
            await linkLogin(instance.login, church, { active: false });
            const endpoint = await createWebhookEndpoint(context, {
                url: "https://hooks.example.com/advenia",
                description: null,
                events: ["person.reactivated", "church.administrator_added"],
            });

            const named = await updatePerson(await resolveChurchContext(instance.actor, { id: church.id }), instance.login.personId, {
                churchAdministrator: true,
            });

            expect(named).toMatchObject({ active: true, churchAdministrator: true });
            const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
            // Newest first
            expect(deliveries.map(({ eventType }) => eventType)).toEqual(["church.administrator_added", "person.reactivated"]);
        });

        it("is the Instance administrator's alone, and for their own Person only", async () => {
            const { church, context } = await churchWithAdministrator();
            const instance = await instanceAdministrator();
            const instanceContext = await resolveChurchContext(instance.actor, { id: church.id });
            const stranger = await regularLogin();

            // Another login, not linked to the Church: not one of its people
            await failure(updatePerson(instanceContext, stranger.login.personId, { churchAdministrator: true }), 404, "PERSON_NOT_FOUND");
            // A Church administrator can't tie a login elsewhere to their Church either
            await failure(updatePerson(context, stranger.login.personId, { churchAdministrator: true }), 404, "PERSON_NOT_FOUND");
            await failure(resolveChurchContext(stranger.actor, { id: church.id }), 404, "CHURCH_NOT_FOUND");
            expect(await db.link.count({ where: { personId: stranger.login.personId } })).toBe(0);
        });
    });
});

describe("last used", () => {
    it("shows when a login last used the Church, for who may read it", async () => {
        const { church, context } = await churchWithAdministrator();
        const bruno = await regularLogin();
        await linkLogin(bruno.login, church);
        const davi = await register(context);

        expect(await getPerson(context, bruno.login.personId)).toMatchObject({ lastUsedAt: null });
        await openChurch(await resolveChurchContext(bruno.actor, { id: church.id }));

        expect((await getPerson(context, bruno.login.personId)).lastUsedAt).toBeInstanceOf(Date);
        expect(await getPerson(context, davi.id)).toMatchObject({ lastUsedAt: null });
    });
});

// A Person's photo: uploaded through the uploads API, checked as the avatar is, kept under a key per Person
// and read through one Church-scoped route.

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 5, 6, 7, 8]);

/** An upload of the actor's, as `POST /api/v1/uploads` leaves it. */
const uploaded = (actor: Actor, bytes: Uint8Array<ArrayBuffer>, fileName = "photo.png") =>
    createUpload(actor, { fileName, contentType: "image/png", declaredSize: bytes.byteLength, body: new Response(bytes).body });

/** The storage key of the photo a Person's URL shows (each photo is stored under a key of its own). */
const photoKeyOf = (person: { photo: string | null }) =>
    `persons/photos/${new URL(person.photo!, "http://localhost").searchParams.get("v")}`;

/** The bytes of a stored file read back through a service. */
const bytesOf = async (file: { body: ReadableStream }) => new Uint8Array(await new Response(file.body).arrayBuffer());

describe("a Person's photo", () => {
    it("is set when registering, from an upload, and read through the Church's route", async () => {
        const { church, admin, context } = await churchWithAdministrator();
        const upload = await uploaded(admin.actor, PNG);

        const davi = await register(context, { photoUploadId: upload.id });

        expect(davi.photo).toMatch(new RegExp(`^/api/v1/churches/${church.id}/persons/${davi.id}/photo\\?v=[\\w-]+$`));
        const photo = await getPersonPhoto(context, davi.id);
        expect(photo.contentType).toBe("image/png");
        expect(await bytesOf(photo)).toEqual(PNG);
        // The upload was used up: it can't be attached twice
        await failure(register(context, { name: "Eva", photoUploadId: upload.id }), 400, "UPLOAD_NOT_CLAIMABLE");
        expect(storedFiles.has(photoKeyOf(davi))).toBe(true);
        expect([...storedFiles.keys()].filter((key) => key.startsWith(`uploads/${admin.login.id}/`))).toEqual([]);
    });

    it("is refused unless PNG, JPEG or WebP up to 2 MB, judged by the content, and nothing is registered then", async () => {
        const { admin, context } = await churchWithAdministrator();
        const svg = await uploaded(admin.actor, new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"));
        const large = new Uint8Array(2 * 1024 * 1024 + 1);
        large.set(PNG);
        const tooLarge = await uploaded(admin.actor, large);

        await failure(register(context, { photoUploadId: svg.id }), 400, "UNSUPPORTED_FILE_TYPE");
        await failure(register(context, { photoUploadId: tooLarge.id }), 400, "FILE_TOO_LARGE");
        expect((await listPersons(context, listPersonsQuery.parse({}))).pagination.total).toBe(1); // the administrator
    });

    it("takes only the caller's own uploads", async () => {
        const { church, context } = await churchWithAdministrator();
        const other = await regularLogin();
        await linkLogin(other.login, church, { churchAdministrator: true });
        const theirs = await uploaded(other.actor, PNG);
        await expect(register(context, { photoUploadId: theirs.id })).rejects.toMatchObject({ status: 400, code: "UPLOAD_NOT_CLAIMABLE" });
    });

    it("is changed and cleared when editing, clearing deleting the file, each change a new version", async () => {
        const { admin, context } = await churchWithAdministrator();
        const davi = await register(context, { photoUploadId: (await uploaded(admin.actor, PNG)).id });

        const changed = await updatePerson(context, davi.id, { photoUploadId: (await uploaded(admin.actor, JPEG)).id });
        expect(changed.photo).not.toBe(davi.photo);
        // The photo it replaced goes
        expect(storedFiles.has(photoKeyOf(davi))).toBe(false);
        expect(changed.photo).toMatch(/\/photo\?v=[\w-]+$/);
        const photo = await getPersonPhoto(context, davi.id);
        expect(photo.contentType).toBe("image/jpeg");
        expect(await bytesOf(photo)).toEqual(JPEG);

        const cleared = await updatePerson(context, davi.id, { photoUploadId: null });
        expect(cleared.photo).toBeNull();
        expect(storedFiles.has(photoKeyOf(changed))).toBe(false);
        await failure(getPersonPhoto(context, davi.id), 404, "PHOTO_NOT_FOUND");
        // Clearing no photo changes nothing
        expect((await updatePerson(context, davi.id, { photoUploadId: null })).updatedAt).toEqual(cleared.updatedAt);

        const { data: logs } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "person.update" }));
        expect(logs.map(({ metadata }) => metadata)).toEqual([{ fields: ["photo"] }, { fields: ["photo"] }]);
    });

    it("of a Person with a login is their avatar, never set by the Church", async () => {
        const { church, admin, context } = await churchWithAdministrator();
        const bruno = await regularLogin();
        await linkLogin(bruno.login, church);
        await setAvatar(bruno.actor, new File([PNG], "me.png"));

        const person = await getPerson(context, bruno.login.personId);
        expect(person.photo).toMatch(new RegExp(`^/api/v1/churches/${church.id}/persons/${bruno.login.personId}/photo\\?v=[\\w-]+$`));
        expect(await bytesOf(await getPersonPhoto(context, bruno.login.personId))).toEqual(PNG);
        const upload = await uploaded(admin.actor, JPEG);
        await failure(updatePerson(context, bruno.login.personId, { photoUploadId: upload.id }), 409, "PERSON_HAS_LOGIN");
        await failure(updatePerson(context, bruno.login.personId, { photoUploadId: null }), 409, "PERSON_HAS_LOGIN");
    });

    it("stays as it was when the edit is refused after the new photo was stored, the upload still usable", async () => {
        const { church, admin, context } = await churchWithAdministrator();
        const davi = await register(context, { photoUploadId: (await uploaded(admin.actor, PNG)).id });
        await personWithoutLogin(church, { name: "Eva", email: "eva@example.com" });
        const files = [...storedFiles.keys()].filter((key) => key.startsWith("persons/photos/")).length;
        const upload = await uploaded(admin.actor, JPEG);

        // Refused inside the transaction (the e-mail is Eva's), after the new photo was stored
        await failure(updatePerson(context, davi.id, { email: "eva@example.com", photoUploadId: upload.id }), 409, "EMAIL_TAKEN");

        expect(await getPerson(context, davi.id)).toEqual(davi);
        expect(await bytesOf(await getPersonPhoto(context, davi.id))).toEqual(PNG);
        expect([...storedFiles.keys()].filter((key) => key.startsWith("persons/photos/"))).toHaveLength(files);
        expect((await updatePerson(context, davi.id, { photoUploadId: upload.id })).photo).not.toBe(davi.photo);
    });

    it("left behind by a storage failure is collected by the maintenance cleanup once a day old, never one in use", async () => {
        const { admin, context } = await churchWithAdministrator();
        const davi = await register(context, { photoUploadId: (await uploaded(admin.actor, PNG)).id });
        const inUse = photoKeyOf(davi);
        const orphan = "persons/photos/orphan-old";
        const fresh = "persons/photos/orphan-new";
        await uploadFile({ key: orphan, body: PNG, contentType: "image/png" });
        await uploadFile({ key: fresh, body: PNG, contentType: "image/png" });
        const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
        storedAt.set(orphan, twoDaysAgo);
        storedAt.set(inUse, twoDaysAgo);

        await deleteOrphanPhotos();

        expect(storedFiles.has(orphan)).toBe(false);
        // A photo still being attached, and one a Person shows, stay
        expect(storedFiles.has(fresh)).toBe(true);
        expect(await bytesOf(await getPersonPhoto(context, davi.id))).toEqual(PNG);
    });

    it("of a login signed in elsewhere (a social sign-in's picture) is that picture's own URL", async () => {
        const { church, context } = await churchWithAdministrator();
        const grace = await regularLogin();
        await linkLogin(grace.login, church);
        await db.user.update({ where: { id: grace.login.id }, data: { image: "https://images.example.com/grace.png" } });

        expect((await getPerson(context, grace.login.personId)).photo).toBe("https://images.example.com/grace.png");
    });

    it("is read by everyone with an active Link in the Church and the Instance administrator, inactive Persons included", async () => {
        const { church, admin, context } = await churchWithAdministrator();
        const davi = await register(context, { photoUploadId: (await uploaded(admin.actor, PNG)).id });
        await deactivateLink(await db.link.findFirstOrThrow({ where: { personId: davi.id }, select: { id: true } }));
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const instance = await instanceAdministrator();

        for (const reader of [member, instance]) {
            const readerContext = await resolveChurchContext(reader.actor, { id: church.id });
            expect(await bytesOf(await getPersonPhoto(readerContext, davi.id))).toEqual(PNG);
        }
        // Not through an inactive Link, nor of someone outside the Church
        const former = await regularLogin();
        await deactivateLink(await linkLogin(former.login, church));
        await expect(resolveChurchContext(former.actor, { id: church.id })).rejects.toMatchObject({ status: 404 });
        const elsewhere = await createChurchRow();
        const stranger = await personWithoutLogin(elsewhere);
        await failure(getPersonPhoto(context, stranger.person.id), 404, "PERSON_NOT_FOUND");
    });

    it("is pointed at by the webhook payload", async () => {
        const { admin, context } = await churchWithAdministrator();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["person.created"],
        });
        const davi = await register(context, { photoUploadId: (await uploaded(admin.actor, PNG)).id });

        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(deliveries.map(({ payload }) => (payload as { data: { photo: string } }).data.photo)).toEqual([davi.photo]);
    });
});

// Invitations to a login: sending, resending and cancelling; accepting and declining come later.

describe("Invitations", () => {
    async function withInvitee(email: string | null = "davi@example.com") {
        const setup = await churchWithAdministrator({ name: "IASD Central", defaultLanguage: "pt-BR" });
        const davi = await register(setup.context, { name: "Davi Lima", email: email ?? undefined });
        return { ...setup, davi };
    }

    /** The token in an Invitation e-mail's link. */
    const tokenOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);
    const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

    const invitationEntries = async (context: ChurchContext, personId: string) =>
        (
            await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: personId, sort: "createdAt:asc", action: "person." }))
        ).data
            .filter(({ action }) => action.startsWith("person.invite"))
            .map(({ action, metadata }) => ({ action, metadata }));

    it("invites a Person without a login, pending for 7 days, shown on the Person", async () => {
        const { context, davi } = await withInvitee();
        const before = Date.now();

        const invitation = await sendInvitation(context, davi.id, { asChurchAdministrator: true });

        expect(invitation).toMatchObject({ state: "pending", asChurchAdministrator: true });
        expect(invitation.sentAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
        expect(invitation.expiresAt.getTime() - invitation.sentAt.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
        expect((await getPerson(context, davi.id)).invitation).toEqual(invitation);
        // Nothing is created or linked until the person accepts
        expect(await getPerson(context, davi.id)).toMatchObject({ hasLogin: false, churchAdministrator: false });
    });

    it("sends one neutral e-mail naming the Church and the inviter, in the Person's language or the Church's", async () => {
        const { church, context, davi } = await withInvitee();
        const grace = await register(context, { name: "Grace", email: "grace@example.com", phone: undefined, language: "en" });

        await sendInvitation(context, davi.id, {});
        await sendInvitation(context, grace.id, {});

        const emails = await queuedEmails();
        expect(emails).toEqual([
            {
                template: "church-invite",
                to: "davi@example.com",
                locale: "pt-BR",
                props: {
                    name: "Davi Lima",
                    church: church.name,
                    inviter: "Ana Admin",
                    url: expect.stringMatching(/\/invitation\/[\w-]+$/),
                    privacyUrl: expect.stringContaining(`/${church.slug}/privacy`),
                    contact: null,
                },
            },
            expect.objectContaining({ template: "church-invite", to: "grace@example.com", locale: "en" }),
        ]);
    });

    it("sends the same e-mail when the address already has a login elsewhere", async () => {
        const elsewhere = await createChurchRow();
        const { login } = await regularLogin({ name: "Davi (own login)", email: "davi@example.com" });
        await linkLogin(login, elsewhere);
        const { church, context, davi } = await withInvitee();

        await expect(sendInvitation(context, davi.id, {})).resolves.toMatchObject({ state: "pending" });

        const [email] = await queuedEmails();
        expect(email).toEqual({
            template: "church-invite",
            to: "davi@example.com",
            locale: "pt-BR",
            props: {
                name: "Davi Lima",
                church: church.name,
                inviter: "Ana Admin",
                url: expect.any(String),
                privacyUrl: expect.stringContaining(`/${church.slug}/privacy`),
                contact: null,
            },
        });
    });

    it("invites only a Person without a login, with an e-mail and an active Link", async () => {
        const { church, context, davi } = await withInvitee();
        const phoneOnly = await register(context, { name: "Eva", phone: "+5511977776666" });
        const inactive = await register(context, { name: "Fábio", phone: "+5511966665555", email: "fabio@example.com" });
        await updatePerson(context, inactive.id, { active: false });
        const bruno = await regularLogin({ name: "Bruno Lima" });
        await linkLogin(bruno.login, church);
        const other = await churchWithAdministrator();
        const stranger = await register(other.context, { email: "stranger@example.com" });

        await failure(sendInvitation(context, bruno.login.personId, {}), 409, "PERSON_HAS_LOGIN");
        await failure(sendInvitation(context, phoneOnly.id, {}), 409, "EMAIL_REQUIRED");
        await failure(sendInvitation(context, inactive.id, {}), 409, "PERSON_INACTIVE");
        await failure(sendInvitation(context, stranger.id, {}), 404, "PERSON_NOT_FOUND");
        expect(await queuedEmails()).toEqual([]);
        expect((await getPerson(context, davi.id)).invitation).toBeNull();
    });

    it("is sent and cancelled by the Church's administrators only", async () => {
        const { church, context, davi } = await withInvitee();
        const instance = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instance.actor, { id: church.id });
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });

        await failure(sendInvitation(instanceContext, davi.id, {}), 403, "FORBIDDEN");
        await failure(sendInvitation(memberContext, davi.id, {}), 403, "FORBIDDEN");
        await sendInvitation(context, davi.id, {});
        await failure(cancelInvitation(instanceContext, davi.id), 403, "FORBIDDEN");
        await failure(cancelInvitation(memberContext, davi.id), 403, "FORBIDDEN");
        // The Instance administrator reads it like the Church's administrators
        expect((await getPerson(instanceContext, davi.id)).invitation).toMatchObject({ state: "pending" });
    });

    it("resending kills the old link with a new token and expiry", async () => {
        const { context, davi } = await withInvitee();
        const first = await sendInvitation(context, davi.id, {});

        const second = await sendInvitation(context, davi.id, { asChurchAdministrator: true });

        const [old, current] = (await queuedEmails()).map(({ props }) => tokenOf((props as { url: string }).url));
        expect(old).not.toBe(current);
        const rows = await db.invitation.findMany({ where: { personId: davi.id }, select: { tokenHash: true } });
        expect(rows).toEqual([{ tokenHash: hashOf(current!) }]);
        expect(second.sentAt.getTime()).toBeGreaterThanOrEqual(first.sentAt.getTime());
        expect(second.expiresAt.getTime()).toBeGreaterThanOrEqual(first.expiresAt.getTime());
        expect(second.asChurchAdministrator).toBe(true);
    });

    it("shows an expired or declined Invitation as such, and resending makes it pending again", async () => {
        const { context, davi } = await withInvitee();
        await sendInvitation(context, davi.id, {});
        await db.invitation.update({ where: { personId: davi.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
        expect((await getPerson(context, davi.id)).invitation).toMatchObject({ state: "expired" });
        await db.invitation.update({ where: { personId: davi.id }, data: { declinedAt: new Date() } });
        expect((await getPerson(context, davi.id)).invitation).toMatchObject({ state: "declined" });

        expect(await sendInvitation(context, davi.id, {})).toMatchObject({ state: "pending" });
        expect((await getPerson(context, davi.id)).invitation).toMatchObject({ state: "pending" });
    });

    it("is cancelled, its link dead; cancelling none is not found", async () => {
        const { context, davi } = await withInvitee();
        await sendInvitation(context, davi.id, {});

        await cancelInvitation(context, davi.id);

        expect((await getPerson(context, davi.id)).invitation).toBeNull();
        expect(await db.invitation.count()).toBe(0);
        await failure(cancelInvitation(context, davi.id), 404, "INVITATION_NOT_FOUND");
    });

    it("is cancelled by changing or clearing the e-mail and by deactivating, never by other edits", async () => {
        const { context, davi } = await withInvitee();
        const eva = await register(context, { name: "Eva", phone: "+5511977776666", email: "eva@example.com" });
        const fabio = await register(context, { name: "Fábio", phone: "+5511966665555", email: "fabio@example.com" });
        for (const { id } of [davi, eva, fabio]) await sendInvitation(context, id, {});

        await updatePerson(context, davi.id, { churchOffice: "Elder", email: "DAVI@example.com" });
        expect((await getPerson(context, davi.id)).invitation).toMatchObject({ state: "pending" });
        await updatePerson(context, davi.id, { email: "davi.lima@example.com" });
        await updatePerson(context, eva.id, { email: null });
        await updatePerson(context, fabio.id, { active: false });

        for (const { id } of [davi, eva, fabio]) expect((await getPerson(context, id)).invitation).toBeNull();
        expect(await invitationEntries(context, davi.id)).toEqual([
            { action: "person.invite", metadata: { resend: false, asChurchAdministrator: false } },
            { action: "person.invite-cancel", metadata: { reason: "email-changed" } },
        ]);
        expect((await invitationEntries(context, fabio.id)).at(-1)).toEqual({
            action: "person.invite-cancel",
            metadata: { reason: "deactivated" },
        });
        // Reactivating restores no Invitation
        await updatePerson(context, fabio.id, { active: true });
        expect((await getPerson(context, fabio.id)).invitation).toBeNull();
    });

    it("is audited: whether it was a resend and as Church administrator, and why it was cancelled", async () => {
        const { admin, context, davi } = await withInvitee();
        await sendInvitation(context, davi.id, {});
        await sendInvitation(context, davi.id, { asChurchAdministrator: true });
        await cancelInvitation(context, davi.id);

        expect(await invitationEntries(context, davi.id)).toEqual([
            { action: "person.invite", metadata: { resend: false, asChurchAdministrator: false } },
            { action: "person.invite", metadata: { resend: true, asChurchAdministrator: true } },
            { action: "person.invite-cancel", metadata: { reason: "cancelled" } },
        ]);
        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: davi.id, action: "person." }));
        const invitations = data.filter(({ action }) => action.startsWith("person.invite"));
        expect(invitations).toHaveLength(3);
        expect(invitations.every(({ user }) => user?.id === admin.login.id)).toBe(true);
    });

    it("caps each inviter at 30 an hour, on the budget the Instance invitations use", async () => {
        const { context, davi } = await withInvitee();
        for (let sent = 0; sent < 30; sent += 1) await sendInvitation(context, davi.id, {});

        await failure(sendInvitation(context, davi.id, {}), 429, "TOO_MANY_REQUESTS");
        expect(await queuedEmails()).toHaveLength(30);
        // Another administrator has a budget of their own
        const bruno = await regularLogin();
        await linkLogin(bruno.login, context.church, { churchAdministrator: true });
        const brunoContext = await resolveChurchContext(bruno.actor, { id: context.church.id });
        await expect(sendInvitation(brunoContext, davi.id, {})).resolves.toMatchObject({ state: "pending" });
    });

    it("is sent while registering, the e-mail after the Person is saved", async () => {
        const { context } = await churchWithAdministrator();

        const davi = await register(context, { email: "davi@example.com", invite: true, inviteAsChurchAdministrator: true });

        expect(davi.invitation).toMatchObject({ state: "pending", asChurchAdministrator: true });
        expect(await queuedEmails()).toEqual([expect.objectContaining({ template: "church-invite", to: "davi@example.com" })]);
        expect((await invitationEntries(context, davi.id)).map(({ action }) => action)).toEqual(["person.invite"]);
    });

    it("refuses inviting while registering without an e-mail, registering nothing", async () => {
        const { context } = await churchWithAdministrator();

        await failure(register(context, { invite: true }), 409, "EMAIL_REQUIRED");

        expect(await db.person.count({ where: { userId: null } })).toBe(0);
        expect(await queuedEmails()).toEqual([]);
    });

    it("is listed behind the Login invitation filter, with its count", async () => {
        const { context, davi } = await withInvitee();
        await register(context, { name: "Eva", phone: "+5511977776666" });
        await sendInvitation(context, davi.id, {});

        const { data } = await listPersons(context, listPersonsQuery.parse({ filter: "invitation" }));
        expect(data.map(({ id }) => id)).toEqual([davi.id]);
        expect(await countPersons(context, personCountsQuery.parse({}))).toMatchObject({ active: 3, invitation: 1 });
    });
});

// Accepting or declining an Invitation: the invitee holds only the link's token.

describe("an Invitation's link", () => {
    /** A Church with an administrator and Davi, a Person without a login, invited: the token from the e-mail's link. */
    async function invited(input: Partial<RegisterPersonInput> = {}, asChurchAdministrator = false) {
        const setup = await churchWithAdministrator({ name: "IASD Central", defaultLanguage: "pt-BR" });
        const davi = await register(setup.context, { name: "Davi Lima", email: "davi@example.com", ...input });
        await sendInvitation(setup.context, davi.id, { asChurchAdministrator });
        const emails = await queuedEmails();
        const url = emails.at(-1)!.props.url as string;
        return { ...setup, davi, token: url.slice(url.lastIndexOf("/") + 1) };
    }

    it("names the Church, the inviter, the invitee and the expiry, saying whether the e-mail has a login", async () => {
        const { davi, token } = await invited();

        expect(await getInvitationByToken(token)).toEqual({
            churchName: "IASD Central",
            notice: null,
            minor: false,
            inviterName: "Ana Admin",
            name: "Davi Lima",
            email: "davi@example.com",
            hasLogin: false,
            expiresAt: (await db.invitation.findUniqueOrThrow({ where: { personId: davi.id } })).expiresAt,
        });

        await regularLogin({ name: "Davi's own", email: "davi@example.com" });
        expect(await getInvitationByToken(token)).toMatchObject({ hasLogin: true });
    });

    it("is not found when unknown, resent, cancelled or declined, and expired past its expiry", async () => {
        const { context, davi, token } = await invited();
        await failure(getInvitationByToken("unknown-token"), 404, "INVITATION_NOT_FOUND");

        await db.invitation.update({ where: { personId: davi.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
        await failure(getInvitationByToken(token), 409, "INVITATION_EXPIRED");

        // Resent: the old link dies, the new one works until cancelled
        await sendInvitation(context, davi.id, {});
        await failure(getInvitationByToken(token), 404, "INVITATION_NOT_FOUND");
        const url = (await queuedEmails()).at(-1)!.props.url as string;
        const resent = url.slice(url.lastIndexOf("/") + 1);
        expect(await getInvitationByToken(resent)).toMatchObject({ name: "Davi Lima" });
        await cancelInvitation(context, davi.id);
        await failure(getInvitationByToken(resent), 404, "INVITATION_NOT_FOUND");
    });

    it("accepted with a password, makes the login from what the Church registered, keeping the Person's id", async () => {
        const { church, context, davi, token } = await invited({ phone: "+5511988887777", birthDate: "1990-05-17" });

        const accepted = await acceptInvitation(null, token, { password: "a-long-password" });

        const login = await db.user.findUniqueOrThrow({ where: { email: "davi@example.com" } });
        expect(accepted).toEqual({
            token: expect.any(String),
            personId: davi.id,
            user: { id: login.id, name: "Davi Lima", email: "davi@example.com" },
            church: { id: church.id, slug: church.slug },
        });
        // The Church's language when the Person had none; verified: the link reached the address
        expect(login).toMatchObject({ name: "Davi Lima", locale: "pt-BR", emailVerified: true, role: "user", image: null });
        // The session opened is the new login's
        const session = await db.session.findFirstOrThrow({ where: { token: accepted.token! } });
        expect(session.userId).toBe(login.id);
        // The identity moved to the login: the Person's columns are cleared, phone and birth date stay
        expect(await db.person.findUniqueOrThrow({ where: { id: davi.id } })).toMatchObject({
            userId: login.id,
            name: null,
            email: null,
            photoKey: null,
            language: null,
            phone: "+5511988887777",
            birthDate: new Date("1990-05-17"),
        });
        expect(await personIdOfLogin(login.id)).toBe(davi.id);
        expect(await getPerson(context, davi.id)).toMatchObject({
            hasLogin: true,
            name: "Davi Lima",
            invitation: null,
            churchAdministrator: false,
        });
        // The link is used once
        expect(await db.invitation.count()).toBe(0);
        await failure(acceptInvitation(null, token, { password: "a-long-password" }), 404, "INVITATION_NOT_FOUND");
        // And the new password signs in
        await expect(auth.api.signInEmail({ body: { email: "davi@example.com", password: "a-long-password" } })).resolves.toBeTruthy();
    });

    it("keeps the Person's own language and moves its photo to the login's avatar", async () => {
        const setup = await churchWithAdministrator();
        const upload = await uploaded(setup.admin.actor, PNG);
        const davi = await register(setup.context, { email: "davi@example.com", language: "es-419", photoUploadId: upload.id });
        const { photoKey } = await db.person.findUniqueOrThrow({ where: { id: davi.id } });
        await sendInvitation(setup.context, davi.id, {});
        const url = (await queuedEmails())[0]!.props.url as string;

        const { user } = await acceptInvitation(null, url.slice(url.lastIndexOf("/") + 1), { password: "a-long-password" });

        const login = await db.user.findUniqueOrThrow({ where: { id: user.id } });
        expect(login.locale).toBe("es-419");
        expect(login.image).toMatch(new RegExp(`^/api/v1/users/${user.id}/avatar\\?v=`));
        expect(storedFiles.get(`avatars/${user.id}`)).toEqual({ body: PNG, contentType: "image/png" });
        expect(storedFiles.has(photoKey!)).toBe(false);
        expect(await bytesOf(await getPersonPhoto(setup.context, davi.id))).toEqual(PNG);
        expect((await getPerson(setup.context, davi.id)).photo).toMatch(/\/photo\?v=/);
    });

    it("applies the Church administrator role it was sent with", async () => {
        const { context, davi, token } = await invited({}, true);

        await acceptInvitation(null, token, { password: "a-long-password" });

        expect(await getPerson(context, davi.id)).toMatchObject({ hasLogin: true, churchAdministrator: true });
    });

    it("is audited, and tells the Church's webhooks the Person was updated", async () => {
        const { context, davi, token } = await invited({}, true);
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["person.updated", "church.administrator_added"],
        });

        const { user } = await acceptInvitation(null, token, { password: "a-long-password" });

        const { data: entries } = await listChurchAuditLogs(
            context,
            listAuditLogsQuery.parse({ entityId: davi.id, sort: "createdAt:asc" }),
        );
        expect(entries.map(({ action, user: by, metadata }) => ({ action, userId: by?.id, metadata })).slice(-2)).toEqual([
            { action: "person.login-link", userId: user.id, metadata: null },
            { action: "church.administrator-add", userId: user.id, metadata: null },
        ]);
        const { data: deliveries } = await listWebhookDeliveries(
            context,
            endpoint.id,
            listWebhookDeliveriesQuery.parse({ sort: "createdAt:asc" }),
        );
        expect(deliveries.map(({ eventType }) => eventType).sort()).toEqual(["church.administrator_added", "person.updated"]);
        expect((deliveries[0]!.payload as { data: { id: string; hasLogin: boolean } }).data).toMatchObject({ id: davi.id, hasLogin: true });
    });

    it("needs a password of 8 characters or more when the e-mail has no login", async () => {
        const { token } = await invited();

        await failure(acceptInvitation(null, token, {}), 400, "PASSWORD_REQUIRED");
        await failure(acceptInvitation(null, token, { password: "short" }), 400, "PASSWORD_TOO_SHORT");
        expect(await db.user.count({ where: { email: "davi@example.com" } })).toBe(0);
    });

    it("is refused while the Church is inactive, past its expiry and with an API key", async () => {
        const { admin, church, davi, token } = await invited();
        await failure(acceptInvitation(apiKeyActorFor(admin.login), token, { password: "a-long-password" }), 403, "SESSION_REQUIRED");

        await deactivateChurchRow(church);
        await failure(acceptInvitation(null, token, { password: "a-long-password" }), 409, "CHURCH_INACTIVE");

        await db.church.update({ where: { id: church.id }, data: { active: true } });
        await db.invitation.update({ where: { personId: davi.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
        await failure(acceptInvitation(null, token, { password: "a-long-password" }), 409, "INVITATION_EXPIRED");
        expect(await db.user.count({ where: { email: "davi@example.com" } })).toBe(0);
    });

    it("declined, shows as declined to the administrators, is audited and its link is dead", async () => {
        const { context, davi, token } = await invited();

        await declineInvitation(null, token);

        expect((await getPerson(context, davi.id)).invitation).toMatchObject({ state: "declined" });
        expect(await getPerson(context, davi.id)).toMatchObject({ hasLogin: false });
        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: davi.id, sort: "createdAt:asc" }));
        expect(data.at(-1)).toMatchObject({ action: "person.invite-decline", user: null });
        await failure(getInvitationByToken(token), 404, "INVITATION_NOT_FOUND");
        await failure(declineInvitation(null, token), 404, "INVITATION_NOT_FOUND");
        await failure(acceptInvitation(null, token, { password: "a-long-password" }), 404, "INVITATION_NOT_FOUND");
    });

    it("is declined even while the Church is inactive, but never with an API key", async () => {
        const { admin, church, davi, token } = await invited();
        await failure(declineInvitation(apiKeyActorFor(admin.login), token), 403, "SESSION_REQUIRED");

        await deactivateChurchRow(church);
        await declineInvitation(null, token);

        expect(await db.invitation.findUniqueOrThrow({ where: { personId: davi.id } })).toMatchObject({ declinedAt: expect.any(Date) });
    });
});

describe("an Invitation's link, when the e-mail already has a login", () => {
    /**
     * A Church whose administrator registered Davi, invited, with what the Church keeps about him; and Davi's own
     * login, with its own identity, which already has a Person.
     */
    async function invitedWithLogin(asChurchAdministrator = false) {
        const setup = await churchWithAdministrator({ name: "IASD Central" });
        const upload = await uploaded(setup.admin.actor, PNG);
        const davi = await register(setup.context, {
            name: "Davi as registered",
            email: "davi@example.com",
            phone: "+5511988887777",
            birthDate: "1980-01-01",
            churchOffice: "Deacon",
            notes: "Plays the organ",
            photoUploadId: upload.id,
        });
        await sendInvitation(setup.context, davi.id, { asChurchAdministrator });
        const url = (await queuedEmails()).at(-1)!.props.url as string;
        const own = await regularLogin({ name: "Davi Lima", email: "davi@example.com" });
        const ownPersonId = await personIdOfLogin(own.login.id);
        await db.person.update({ where: { id: ownPersonId }, data: { phone: "+5511977776666", birthDate: new Date("1990-05-17") } });
        return { ...setup, davi, own, ownPersonId, token: url.slice(url.lastIndexOf("/") + 1) };
    }

    it("merges the Church's Person into the login: the login's identity wins, the Church keeps what it recorded", async () => {
        const { church, context, davi, own, ownPersonId, token } = await invitedWithLogin();
        const { photoKey } = await db.person.findUniqueOrThrow({ where: { id: davi.id } });

        const accepted = await acceptInvitation(own.actor, token, {});

        // The caller's own session stays: no new one is opened
        expect(accepted).toEqual({
            token: null,
            personId: ownPersonId,
            user: { id: own.login.id, name: "Davi Lima", email: "davi@example.com" },
            church: { id: church.id, slug: church.slug },
        });
        expect(await getPerson(context, ownPersonId)).toMatchObject({
            id: ownPersonId,
            hasLogin: true,
            name: "Davi Lima",
            phone: "+5511977776666",
            birthDate: "1990-05-17",
            churchOffice: "Deacon",
            notes: "Plays the organ",
            churchAdministrator: false,
            invitation: null,
        });
        // The Church's Person is gone, with its photo file and the Invitation
        await failure(getPerson(context, davi.id), 404, "PERSON_NOT_FOUND");
        expect(await db.person.count({ where: { id: davi.id } })).toBe(0);
        expect(storedFiles.has(photoKey!)).toBe(false);
        expect(await db.invitation.count()).toBe(0);
        await failure(getInvitationByToken(token), 404, "INVITATION_NOT_FOUND");
        expect(await loginsWithoutPerson()).toEqual([]);
    });

    it("keeps an opt-out when the Church Person merges into their existing Login", async () => {
        const { own, davi, token } = await invitedWithLogin(false);
        expect(await getPreferences(own.actor)).toMatchObject({ receiveWhatsApp: true });
        await confirmWhatsAppOptOut(null, whatsAppOptOutToken(davi.id));

        await acceptInvitation(own.actor, token, {});

        expect(await getPreferences(own.actor)).toMatchObject({ receiveWhatsApp: false });
    });

    it("keeps the Guest mark and applies the Church administrator role it was sent with", async () => {
        const { context, davi, own, ownPersonId, token } = await invitedWithLogin(true);
        await updatePerson(context, davi.id, { guest: true, guestFrom: "IASD Norte" });

        await acceptInvitation(own.actor, token, {});

        expect(await getPerson(context, ownPersonId)).toMatchObject({ guest: true, guestFrom: "IASD Norte", churchAdministrator: true });
    });

    it("tells integrations which Person id it replaced, re-points its deliveries and is audited without values", async () => {
        const { context, davi, own, ownPersonId, token } = await invitedWithLogin(true);
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["person.created", "person.updated", "church.administrator_added"],
        });
        await updatePerson(context, davi.id, { churchOffice: "Elder" });

        await acceptInvitation(own.actor, token, {});

        const { data: deliveries } = await listWebhookDeliveries(
            context,
            endpoint.id,
            listWebhookDeliveriesQuery.parse({ sort: "createdAt:asc" }),
        );
        expect(deliveries.map(({ eventType }) => eventType).sort()).toEqual([
            "church.administrator_added",
            "person.created",
            "person.updated",
        ]);
        const created = deliveries.find(({ eventType }) => eventType === "person.created")!;
        expect((created.payload as { data: object }).data).toMatchObject({ id: ownPersonId, mergedFromPersonId: davi.id });
        // Every delivery naming the Church's Person now names the login's, so removing its data finds them
        const references = await db.webhookDelivery.findMany({ where: { endpointId: endpoint.id }, select: { personId: true } });
        expect(references.map(({ personId }) => personId)).toEqual([ownPersonId, ownPersonId, ownPersonId]);

        const { data: entries } = await listChurchAuditLogs(
            context,
            listAuditLogsQuery.parse({ entityId: ownPersonId, sort: "createdAt:asc" }),
        );
        expect(entries.map(({ action, user, metadata }) => ({ action, userId: user?.id, metadata }))).toEqual([
            { action: "person.login-link", userId: own.login.id, metadata: { mergedPersonId: davi.id } },
            { action: "church.administrator-add", userId: own.login.id, metadata: null },
        ]);
    });

    it("needs that login's session: none, another login's or an API key is refused", async () => {
        const { admin, davi, own, token } = await invitedWithLogin();

        await failure(acceptInvitation(null, token, { password: "a-long-password" }), 403, "INVITATION_SIGN_IN_REQUIRED");
        await failure(acceptInvitation(admin.actor, token, {}), 403, "INVITATION_SIGN_IN_REQUIRED");
        await failure(acceptInvitation(apiKeyActorFor(own.login), token, {}), 403, "SESSION_REQUIRED");
        expect(await db.person.count({ where: { id: davi.id } })).toBe(1);
        expect(await getInvitationByToken(token)).toMatchObject({ hasLogin: true });
    });

    it("is refused while the Church is inactive", async () => {
        const { church, davi, own, token } = await invitedWithLogin();
        await deactivateChurchRow(church);

        await failure(acceptInvitation(own.actor, token, {}), 409, "CHURCH_INACTIVE");
        expect(await db.person.count({ where: { id: davi.id } })).toBe(1);
    });

    it("cancels the Invitation when the login is already linked to the Church: Links are never merged", async () => {
        const { church, context, davi, own, token } = await invitedWithLogin();
        await linkLogin(own.login, church);

        await failure(acceptInvitation(own.actor, token, {}), 409, "CHURCH_LOGIN_EXISTS");

        expect((await getPerson(context, davi.id)).invitation).toBeNull();
        await failure(getInvitationByToken(token), 404, "INVITATION_NOT_FOUND");
        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: davi.id, sort: "createdAt:asc" }));
        expect(data.at(-1)).toMatchObject({ action: "person.invite-cancel", metadata: { reason: "church-login-exists" } });
    });

    it("is declined with the token alone, signed in or not, merging nothing", async () => {
        const { context, davi, own, token } = await invitedWithLogin();

        await declineInvitation(null, token);

        expect((await getPerson(context, davi.id)).invitation).toMatchObject({ state: "declined" });
        expect(await db.link.count({ where: { personId: await personIdOfLogin(own.login.id) } })).toBe(0);
    });
});

// A logged-in person's own identity: the profile service, seen at once in every Church they serve.

describe("updateMyProfile", () => {
    /** A login serving in two Churches, the Kenyan one used last. */
    async function servingInTwoChurches() {
        const own = await regularLogin({ name: "Bruno" });
        const brazil = await createChurchRow({ country: "BR" });
        const kenya = await createChurchRow({ country: "KE", timeZone: "Africa/Nairobi" });
        await linkLogin(own.login, brazil);
        await linkLogin(own.login, kenya);
        await openChurch(await resolveChurchContext(own.actor, { id: brazil.id }));
        await openChurch(await resolveChurchContext(own.actor, { id: kenya.id }));
        return { own, brazil, kenya };
    }

    it("changes name, phone and birth date, the phone read from the country of the Church used last", async () => {
        const { own } = await servingInTwoChurches();

        const profile = await updateMyProfile(own.actor, { name: "  Bruno Lima ", phone: "0712 345678", birthDate: "1990-05-17" });

        expect(profile).toEqual({ personId: own.login.personId, phone: "+254712345678", birthDate: "1990-05-17" });
        expect(await getCurrentUser(own.actor)).toMatchObject({ name: "Bruno Lima" });
        expect(await getMyPerson(own.actor)).toEqual(profile);
    });

    it("changes only the fields sent, and clears the phone and the birth date with null", async () => {
        const { own } = await servingInTwoChurches();
        await updateMyProfile(own.actor, { phone: "+5511988887777", birthDate: "1990-05-17" });

        await updateMyProfile(own.actor, { name: "Bruno Lima" });
        expect(await getMyPerson(own.actor)).toMatchObject({ phone: "+5511988887777", birthDate: "1990-05-17" });

        await updateMyProfile(own.actor, { phone: null, birthDate: null });
        expect(await getMyPerson(own.actor)).toMatchObject({ phone: null, birthDate: null });
        expect(await getCurrentUser(own.actor)).toMatchObject({ name: "Bruno Lima" });
    });

    it("refuses a blank name, an invalid phone and a birth date in the future or over 120 years ago", async () => {
        const { own } = await servingInTwoChurches();

        await failure(updateMyProfile(own.actor, { name: "   " }), 400, "PERSON_NAME_REQUIRED");
        await failure(updateMyProfile(own.actor, { phone: "12" }), 400, "PHONE_INVALID");
        await failure(updateMyProfile(own.actor, { birthDate: "2999-01-01" }), 400, "BIRTH_DATE_INVALID");
        await failure(updateMyProfile(own.actor, { birthDate: "1800-01-01" }), 400, "BIRTH_DATE_INVALID");
        expect(await getCurrentUser(own.actor)).toMatchObject({ name: "Bruno" });
    });

    it("takes only international phones from a login with no Link", async () => {
        const { actor } = await regularLogin();

        await failure(updateMyProfile(actor, { phone: "0712 345678" }), 400, "PHONE_INVALID");
        expect(await updateMyProfile(actor, { phone: "+254 712 345678" })).toMatchObject({ phone: "+254712345678" });
    });

    it("works with an API key of the login too", async () => {
        const { own } = await servingInTwoChurches();
        await updateMyProfile(apiKeyActorFor(own.login), { name: "Bruno Lima" });
        expect(await getCurrentUser(own.actor)).toMatchObject({ name: "Bruno Lima" });
    });

    it("is audited in the Instance log with the field names only, and nothing when nothing changed", async () => {
        const { own } = await servingInTwoChurches();

        await updateMyProfile(own.actor, { name: "Bruno Lima", phone: "+5511988887777", birthDate: null });
        await updateMyProfile(own.actor, { name: "Bruno Lima" });

        const { actor: instanceAdmin } = await instanceAdministrator();
        const { data } = await listAuditLogs(instanceAdmin, listAuditLogsQuery.parse({ action: "user.profile-update" }));
        expect(data.map(({ user, entityId, metadata }) => ({ userId: user?.id, entityId, metadata }))).toEqual([
            { userId: own.login.id, entityId: own.login.id, metadata: { fields: ["name", "phone"] } },
        ]);
        expect(JSON.stringify(data.map(({ metadata }) => metadata))).not.toMatch(/Bruno|5511/);
    });

    it("tells the webhooks of every Church where the person has a Link, and no administrator is e-mailed", async () => {
        const { own, brazil, kenya } = await servingInTwoChurches();
        const other = await createChurchRow();
        const endpoints = [];
        for (const church of [brazil, kenya, other]) {
            const admin = await regularLogin();
            await linkLogin(admin.login, church, { churchAdministrator: true });
            const context = await resolveChurchContext(admin.actor, { id: church.id });
            const endpoint = await createWebhookEndpoint(context, {
                url: "https://hooks.example.com/a",
                description: null,
                events: ["person.updated"],
            });
            endpoints.push({ context, endpoint });
        }

        await updateMyProfile(own.actor, { name: "Bruno Lima" });

        const delivered = [];
        for (const { context, endpoint } of endpoints) {
            const { data } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
            delivered.push(data.map(({ eventType, payload }) => ({ eventType, name: (payload as { data: { name: string } }).data.name })));
        }
        expect(delivered).toEqual([
            [{ eventType: "person.updated", name: "Bruno Lima" }],
            [{ eventType: "person.updated", name: "Bruno Lima" }],
            [],
        ]);
        expect(await queuedEmails()).toEqual([]);
    });
});

describe("requestEmailChange", () => {
    /** A signed-in login (bruno@example.com) serving in "IASD Central". */
    async function signedInServing() {
        const own = await signedInLogin({ name: "Bruno", email: "bruno@example.com" });
        const church = await createChurchRow({ name: "IASD Central" });
        await linkLogin(own.login, church);
        return { own, church };
    }

    /** Follows the link of an e-mail as a browser would; the link alone says whose e-mail changes. */
    const follow = (url: string) => auth.handler(new Request(url));

    const emailsTo = async (to: string) => (await queuedEmails()).filter((job) => job.to === to);

    it("is confirmed from the old address, then verified from the new one, and only then changes", async () => {
        const { own } = await signedInServing();

        await requestEmailChange(own.actor, { email: " Bruno.New@Example.com " }, own.headers);

        const [confirm] = await emailsTo("bruno@example.com");
        expect(confirm).toMatchObject({ template: "change-email-confirm", props: { name: "Bruno", newEmail: "bruno.new@example.com" } });
        expect(await emailsTo("bruno.new@example.com")).toEqual([]);
        await follow(confirm!.props.url as string);

        const [verify] = await emailsTo("bruno.new@example.com");
        expect(verify).toMatchObject({ template: "change-email-verify", props: { name: "Bruno" } });
        expect(await getCurrentUser(own.actor)).toMatchObject({ email: "bruno@example.com" });
        await follow(verify!.props.url as string);

        expect(await getCurrentUser(own.actor)).toMatchObject({ email: "bruno.new@example.com", emailVerified: true });
    });

    it("asks a login whose e-mail isn't verified to confirm it first, so a borrowed session can't move the account", async () => {
        const own = await signedInLogin({ name: "Bruno", email: "bruno@example.com", verified: false });

        await failure(requestEmailChange(own.actor, { email: "bruno.new@example.com" }, own.headers), 409, "EMAIL_NOT_VERIFIED");

        expect(await emailsTo("bruno.new@example.com")).toEqual([]);
        const [verify] = await emailsTo("bruno@example.com");
        expect(verify).toMatchObject({ template: "verify-email" });
        await follow(verify!.props.url as string);

        await requestEmailChange(own.actor, { email: "bruno.new@example.com" }, own.headers);
        expect((await emailsTo("bruno@example.com")).map(({ template }) => template)).toEqual(["verify-email", "change-email-confirm"]);
        expect(await emailsTo("bruno.new@example.com")).toEqual([]);
    });

    it("refuses, before sending anything, an address another Person uses in one of the person's Churches, naming the Church", async () => {
        const { own, church } = await signedInServing();
        await personWithoutLogin(church, { email: "maria@example.com", active: false });
        const carla = await regularLogin({ email: "carla@example.com" });
        await linkLogin(carla.login, church);

        const error = await failure(requestEmailChange(own.actor, { email: "maria@example.com" }, own.headers), 409, "EMAIL_TAKEN");
        expect(error.details).toEqual({ church: "IASD Central" });
        await failure(requestEmailChange(own.actor, { email: "carla@example.com" }, own.headers), 409, "EMAIL_TAKEN");
        expect(await queuedEmails()).toEqual([]);
    });

    it("answers the same for an address used only in other Churches or by a login elsewhere", async () => {
        const { own } = await signedInServing();
        const elsewhere = await createChurchRow();
        await personWithoutLogin(elsewhere, { email: "maria@example.com" });
        await regularLogin({ email: "carla@example.com" });

        await expect(requestEmailChange(own.actor, { email: "maria@example.com" }, own.headers)).resolves.toBeUndefined();
        await expect(requestEmailChange(own.actor, { email: "carla@example.com" }, own.headers)).resolves.toBeUndefined();

        // Only the free address gets a confirmation: Better Auth sends none for another login's, without saying so
        expect((await emailsTo("bruno@example.com")).map(({ props }) => (props as { newEmail?: string }).newEmail)).toEqual([
            "maria@example.com",
        ]);
    });

    it("checks the address again when it is verified, for a Person registered with it meanwhile", async () => {
        const { own, church } = await signedInServing();
        await requestEmailChange(own.actor, { email: "bruno.new@example.com" }, own.headers);
        await follow((await emailsTo("bruno@example.com"))[0]!.props.url as string);

        await personWithoutLogin(church, { email: "bruno.new@example.com" });
        const landed = await follow(
            ((await emailsTo("bruno.new@example.com"))[0]!.props.url as string).replace(
                /callbackURL=[^&]*/,
                `callbackURL=${encodeURIComponent("https://evil.example")}`,
            ),
        );

        // Lands on the settings page, whatever the link was changed to: this refusal comes before Better Auth's own check
        expect(landed.headers.get("location")).toBe("/settings?error=EMAIL_TAKEN");
        expect(await getCurrentUser(own.actor)).toMatchObject({ email: "bruno@example.com" });
    });

    it("is only from a signed-in session, never an API key", async () => {
        const { own } = await signedInServing();
        await failure(
            requestEmailChange(apiKeyActorFor(own.login), { email: "bruno.new@example.com" }, own.headers),
            403,
            "SESSION_REQUIRED",
        );
        expect(await queuedEmails()).toEqual([]);
    });

    it("can't be done, nor the name changed, through Better Auth's own endpoints", async () => {
        const { own } = await signedInServing();
        const post = (path: string, body: object) =>
            auth.handler(
                new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
                    method: "POST",
                    headers: { cookie: own.headers.get("cookie")!, "content-type": "application/json", origin: env.BETTER_AUTH_URL },
                    body: JSON.stringify(body),
                }),
            );

        expect((await post("/change-email", { newEmail: "bruno.new@example.com" })).status).toBe(404);
        expect((await post("/update-user", { name: "Someone Else" })).status).toBe(404);
        expect(await getCurrentUser(own.actor)).toMatchObject({ name: "Bruno", email: "bruno@example.com" });
        expect(await queuedEmails()).toEqual([]);
    });

    it("refuses the current address", async () => {
        const { own } = await signedInServing();
        await failure(requestEmailChange(own.actor, { email: "Bruno@example.com" }, own.headers), 400, "EMAIL_UNCHANGED");
        expect(await queuedEmails()).toEqual([]);
    });

    it("is audited without the addresses, and the change tells the webhooks of the person's Churches", async () => {
        const { own, church } = await signedInServing();
        const admin = await regularLogin();
        await linkLogin(admin.login, church, { churchAdministrator: true });
        const context = await resolveChurchContext(admin.actor, { id: church.id });
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/a",
            description: null,
            events: ["person.updated"],
        });

        await requestEmailChange(own.actor, { email: "bruno.new@example.com" }, own.headers);
        await follow((await emailsTo("bruno@example.com"))[0]!.props.url as string);
        await follow((await emailsTo("bruno.new@example.com"))[0]!.props.url as string);

        const { actor: instanceAdmin } = await instanceAdministrator();
        const { data: all } = await listAuditLogs(instanceAdmin, listAuditLogsQuery.parse({ action: "user.", sort: "createdAt:asc" }));
        const data = all.filter(({ action }) => action.startsWith("user.email-change"));
        expect(data.map(({ action, user, entityId }) => ({ action, userId: user?.id, entityId }))).toEqual([
            { action: "user.email-change-request", userId: own.login.id, entityId: own.login.id },
            { action: "user.email-change", userId: own.login.id, entityId: own.login.id },
        ]);
        expect(JSON.stringify(data.map(({ metadata }) => metadata))).not.toMatch(/example\.com/);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(
            deliveries.map(({ eventType, payload }) => ({ eventType, email: (payload as { data: { email: string } }).data.email })),
        ).toEqual([{ eventType: "person.updated", email: "bruno.new@example.com" }]);
    });
});
