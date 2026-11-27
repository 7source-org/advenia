import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { createMinistry, nameMinistryLeader, removeMinistryLeader } from "@/features/ministries/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { ApiError } from "@/lib/api/errors";
import { db } from "@/lib/db";
import {
    actorFor,
    apiKeyActorFor,
    createChurchRow,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    regularLogin,
} from "@/test/db/factories";
import { type RegisterPersonInput, listPersonsQuery, personCountsQuery } from "./schemas";
import { countPersons, getPerson, listPersons, registerPerson } from "./service";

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
            churchAdministrator: false,
            notes: null,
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

        const member = await register(context, { name: "Marta", phone: "+5511977776666", guestFrom: "Somewhere" });
        expect(member).toMatchObject({ guest: false, guestFrom: null });
    });

    it("keeps church office and notes", async () => {
        const { context } = await churchWithAdministrator();
        const marta = await register(context, { churchOffice: "Deaconess", notes: "Prefers to be called by phone" });
        expect(marta).toMatchObject({ churchOffice: "Deaconess", notes: "Prefers to be called by phone" });
    });

    it("is for the Church's administrators only", async () => {
        const { church } = await churchWithAdministrator();
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const instance = await instanceAdministrator();

        await expect(register(await resolveChurchContext(member.actor, { id: church.id }))).rejects.toMatchObject({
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
        expect(JSON.stringify(data)).not.toMatch(/Davi|davi@|Secret|\+55/);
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
        const { notes: _notes, ...withoutNotes } = davi;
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

        expect(await countPersons(context, personCountsQuery.parse({}))).toEqual({ active: 2, guests: 1, inactive: 2 });
        expect(await countPersons(context, personCountsQuery.parse({ search: "gone" }))).toEqual({ active: 0, guests: 0, inactive: 2 });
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

        const member = await regularLogin();
        await linkLogin(member.login, church);
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        await expect(listPersons(memberContext, listPersonsQuery.parse({}))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        await expect(countPersons(memberContext, personCountsQuery.parse({}))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        await expect(getPerson(memberContext, person.id)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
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
