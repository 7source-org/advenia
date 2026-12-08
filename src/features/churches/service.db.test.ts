import { queuedEmails } from "@test/db/emails";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs, listChurchAuditLogs } from "@/features/audit/service";
import { listMinistriesQuery } from "@/features/ministries/schemas";
import { listPersonsQuery } from "@/features/persons/schemas";
import { acceptInvitation, listPersons, registerPerson, updatePerson } from "@/features/persons/service";
import { addMinistryPerson, createMinistry, listMinistries } from "@/features/ministries/service";
import { createWebhookEndpoint } from "@/features/webhooks/service";
import { listUsersQuery } from "@/features/users/schemas";
import { listUsers } from "@/features/users/service";
import type { Actor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import {
    actorFor,
    apiKeyActorFor,
    createChurchRow,
    deactivateChurchRow,
    deactivateLink,
    createLogin,
    instanceAdministrator,
    linkLogin,
    queuedJobs,
    regularLogin,
} from "@test/db/factories";
import { type CreateChurchInput, createChurchSchema, listChurchesQuery, myChurchContextsQuery } from "./schemas";
import {
    createChurch,
    deleteChurch,
    getChurch,
    landingChurch,
    listChurches,
    listMyChurchContexts,
    openChurch,
    resolveChurchContext,
    updateChurch,
} from "./service";

// Fault injection for the atomicity test: the audit entry with this action fails (every other call is the real one)
const failingAuditAction = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("@/lib/audit", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/audit")>();
    return {
        ...actual,
        audit: (async (event, tx) => {
            if (event.action === failingAuditAction.value) throw new Error("audit unavailable");
            return actual.audit(event, tx);
        }) satisfies typeof actual.audit,
    };
});
afterEach(() => {
    failingAuditAction.value = null;
});

const central: CreateChurchInput = {
    name: "IASD Central",
    slug: "iasd-central",
    country: "BR",
    timeZone: "America/Sao_Paulo",
    defaultLanguage: "pt-BR",
    administratorName: "Ana Souza",
    administratorEmail: "ana@example.com",
};
const { administratorName: _name, administratorEmail: _email, ...centralSettings } = central;

describe("createChurch", () => {
    it("lets an Instance administrator create a Church with its required settings", async () => {
        const { actor } = await instanceAdministrator();

        const church = await createChurch(actor, central);

        expect(church).toMatchObject({ ...centralSettings, active: true });
        await expect(getChurch(actor, church.id)).resolves.toEqual(church);
    });

    it("records the creation in the audit log", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurch(actor, central);

        const entries = await listAuditLogs(actor, listAuditLogsQuery.parse({ action: "church." }));
        expect(entries.data).toEqual([
            expect.objectContaining({
                action: "church.create",
                entity: "church",
                entityId: church.id,
                user: expect.objectContaining({ id: actor.userId }),
            }),
        ]);
    });

    it("refuses a slug another Church already has", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, central);

        await expect(createChurch(actor, { ...central, name: "Another" })).rejects.toMatchObject({
            status: 409,
            code: "CHURCH_SLUG_TAKEN",
        });
    });

    it("refuses a malformed or reserved slug even when called without the contract's validation", async () => {
        const { actor } = await instanceAdministrator();

        await expect(createChurch(actor, { ...central, slug: "Bad Slug" })).rejects.toMatchObject({
            status: 400,
            code: "CHURCH_SLUG_INVALID",
        });
        await expect(createChurch(actor, { ...central, slug: "settings" })).rejects.toMatchObject({
            status: 400,
            code: "CHURCH_SLUG_RESERVED",
        });
    });

    it("is forbidden to anyone but an Instance administrator", async () => {
        const { actor } = await regularLogin();
        await expect(createChurch(actor, central)).rejects.toMatchObject({ status: 403 });
    });
});

describe("createChurch with the default Ministries", () => {
    const ministryNames = async (actor: Parameters<typeof resolveChurchContext>[0], churchId: string) => {
        const context = await resolveChurchContext(actor, { id: churchId });
        return (await listMinistries(context, listMinistriesQuery.parse({}))).data.map(({ name, icon, color }) => ({ name, icon, color }));
    };

    it("creates all eight when none are chosen, named in the Church's default language, with their icon and colour", async () => {
        const { actor } = await instanceAdministrator();

        const church = await createChurch(actor, { ...central, defaultLanguage: "es-419" });

        expect(await ministryNames(actor, church.id)).toEqual([
            { name: "Diaconisas", icon: "heart-handshake", color: "rose" },
            { name: "Diáconos", icon: "hand-helping", color: "orange" },
            { name: "Escuela Sabática", icon: "graduation-cap", color: "green" },
            { name: "Limpieza", icon: "sparkles", color: "teal" },
            { name: "Música", icon: "music", color: "violet" },
            { name: "Predicación", icon: "book-open", color: "blue" },
            { name: "Recepción", icon: "door-open", color: "amber" },
            { name: "Sonido", icon: "audio-lines", color: "slate" },
        ]);
    });

    it("creates only the chosen ones, or none", async () => {
        const { actor } = await instanceAdministrator();

        const some = await createChurch(actor, { ...central, defaultMinistries: ["music", "deacons"] });
        const none = await createChurch(actor, { ...central, slug: "vila-nova", defaultMinistries: [] });

        expect((await ministryNames(actor, some.id)).map(({ name }) => name)).toEqual(["Diáconos", "Louvor"]);
        expect(await ministryNames(actor, none.id)).toEqual([]);
    });

    it("refuses an unknown key in the contract", () => {
        const schema = createChurchSchema(((key: string) => key) as never);
        expect(schema.safeParse({ ...central, defaultMinistries: ["music", "choir"] }).success).toBe(false);
    });

    it("records each Ministry in the new Church's audit log and sends no event", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurch(actor, { ...central, defaultMinistries: ["music", "sound"] });

        const context = await resolveChurchContext(actor, { id: church.id });
        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "ministry." }));
        expect(entries.map(({ action, user }) => ({ action, userId: user?.id }))).toEqual([
            { action: "ministry.create", userId: actor.userId },
            { action: "ministry.create", userId: actor.userId },
        ]);
        expect(await queuedJobs("webhook.deliver")).toEqual([]);
    });

    it("leaves no Ministry behind when the Church's creation fails after they were written", async () => {
        const { actor } = await instanceAdministrator();
        // The creation's own audit entry is written after the Ministries, in the same transaction
        failingAuditAction.value = "church.create";

        await expect(createChurch(actor, central)).rejects.toThrow("audit unavailable");

        failingAuditAction.value = null;
        expect((await listChurches(actor, listChurchesQuery.parse({}))).data).toEqual([]);
        // No service lists Ministries without their Church: counted directly, deleted or not
        expect(await db.ministry.count()).toBe(0);
    });
});

describe("listChurches", () => {
    const firstPage = listChurchesQuery.parse({});

    it("lists every Church to an Instance administrator, by name, searchable by name or slug", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, { ...central, name: "Vila Nova", slug: "vila-nova" });
        await createChurch(actor, { ...central, name: "Central", slug: "iasd-central" });
        await createChurch(actor, { ...central, name: "Bairro Alto", slug: "bairro-alto", country: "PT", timeZone: "Europe/Lisbon" });

        const all = await listChurches(actor, firstPage);
        expect(all.data.map((church) => church.name)).toEqual(["Bairro Alto", "Central", "Vila Nova"]);
        expect(all.pagination).toEqual({ page: 1, pageSize: 20, total: 3 });

        const byName = await listChurches(actor, { ...firstPage, search: "nova" });
        expect(byName.data.map((church) => church.slug)).toEqual(["vila-nova"]);
        const bySlug = await listChurches(actor, { ...firstPage, search: "iasd" });
        expect(bySlug.data.map((church) => church.name)).toEqual(["Central"]);
    });

    it("pages and sorts on request", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, { ...central, name: "A", slug: "church-a", country: "PT", timeZone: "Europe/Lisbon" });
        await createChurch(actor, { ...central, name: "B", slug: "church-b", country: "KE", timeZone: "Africa/Nairobi" });

        const page = await listChurches(actor, { ...firstPage, sort: "country:asc", pageSize: 1, page: 2 });
        expect(page.data.map((church) => church.country)).toEqual(["PT"]);
        expect(page.pagination.total).toBe(2);
    });

    it("shows nothing to a login without any Church", async () => {
        const { actor: admin } = await instanceAdministrator();
        await createChurch(admin, central);
        const { actor } = await regularLogin();

        await expect(listChurches(actor, firstPage)).resolves.toEqual({ data: [], pagination: { page: 1, pageSize: 20, total: 0 } });
    });

    it("counts active Links per Church including Guests and Links awaiting Consent, excluding inactive Links", async () => {
        const { actor: instanceAdmin } = await instanceAdministrator();
        const emptyChurch = await createChurchRow({ name: "Empty Church", slug: "empty-church" });
        const populated = await createChurchRow({ name: "Populated Church", slug: "populated-church" });
        const churchAdmin = await regularLogin();
        await linkLogin(churchAdmin.login, populated, { churchAdministrator: true });
        const context = await resolveChurchContext(churchAdmin.actor, { id: populated.id });

        // Guest (active, notRequested consent by default with requireConsent: true)
        const guest = await registerPerson(context, {
            name: "Guest Preacher",
            email: "guest@example.com",
            guest: true,
            guestFrom: "South Church",
        });
        // Active Link with pending (non-expired) consent
        const pending = await registerPerson(context, { name: "Pending Consent", email: "pending@example.com" });
        await db.link.update({
            where: { personId_churchId: { personId: pending.id, churchId: populated.id } },
            data: { consentState: "pending", consentSentAt: new Date(), consentExpiresAt: new Date(Date.now() + 86_400_000) },
        });
        // Active Link with expired pending consent
        const expired = await registerPerson(context, { name: "Expired Consent", email: "expired@example.com" });
        await db.link.update({
            where: { personId_churchId: { personId: expired.id, churchId: populated.id } },
            data: {
                consentState: "pending",
                consentSentAt: new Date(Date.now() - 172_800_000),
                consentExpiresAt: new Date(Date.now() - 86_400_000),
            },
        });
        // Active Link with given consent
        const given = await registerPerson(context, { name: "Given Consent", email: "given@example.com" });
        await db.link.update({
            where: { personId_churchId: { personId: given.id, churchId: populated.id } },
            data: { consentState: "given", consentDate: new Date() },
        });

        const initial = await listChurches(instanceAdmin, firstPage);
        expect(initial.data).toEqual([
            expect.objectContaining({ id: emptyChurch.id, activePersonCount: 0, administratorCount: 0 }),
            expect.objectContaining({ id: populated.id, activePersonCount: 5, administratorCount: 1 }),
        ]);

        // Deactivating a Link decrements activePersonCount immediately; reactivating increments it back
        await updatePerson(context, guest.id, { active: false });
        const afterDeactivate = await listChurches(instanceAdmin, { ...firstPage, search: populated.slug });
        expect(afterDeactivate.data[0]?.activePersonCount).toBe(4);

        await updatePerson(context, guest.id, { active: true });
        const afterReactivate = await listChurches(instanceAdmin, { ...firstPage, search: populated.slug });
        expect(afterReactivate.data[0]?.activePersonCount).toBe(5);
    });

    it("reports activePersonCount on deactivated Churches read-only for an Instance administrator", async () => {
        const { actor: instanceAdmin } = await instanceAdministrator();
        const church = await createChurchRow({ name: "Paused Church", slug: "paused-church" });
        const { login: first } = await regularLogin();
        const { login: second } = await regularLogin();
        await linkLogin(first, church, { churchAdministrator: true });
        await linkLogin(second, church);
        const deactivated = await deactivateChurchRow(church);
        const updatedAtBefore = deactivated.updatedAt;

        const listed = await listChurches(instanceAdmin, firstPage);
        expect(listed.data).toEqual([
            expect.objectContaining({ id: church.id, active: false, activePersonCount: 2, administratorCount: 1 }),
        ]);
        const reloaded = await db.church.findUniqueOrThrow({ where: { id: church.id }, select: { updatedAt: true } });
        expect(reloaded.updatedAt).toEqual(updatedAtBefore);
    });

    it("scopes activePersonCount to the caller's own active Churches for session and read-scoped API keys", async () => {
        const ownActive = await createChurchRow({ name: "Own Active", slug: "own-active" });
        const ownInactive = await createChurchRow({ name: "Own Inactive", slug: "own-inactive", active: false });
        const otherChurch = await createChurchRow({ name: "Other Church", slug: "other-church" });
        const { login: caller, actor: session } = await regularLogin();
        const { login: colleague } = await regularLogin();
        await linkLogin(caller, ownActive);
        await linkLogin(colleague, ownActive);
        await linkLogin(caller, ownInactive);
        await linkLogin(colleague, otherChurch);

        const sessionList = await listChurches(session, firstPage);
        expect(sessionList.data).toEqual([expect.objectContaining({ id: ownActive.id, activePersonCount: 2 })]);

        const apiKeyList = await listChurches(apiKeyActorFor(caller, ["read"]), firstPage);
        expect(apiKeyList.data).toEqual([expect.objectContaining({ id: ownActive.id, activePersonCount: 2 })]);
    });
});

describe("getChurch and resolveChurchContext", () => {
    it("find a Church for an Instance administrator", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurch(actor, central);

        expect((await resolveChurchContext(actor, { slug: "iasd-central" })).church).toEqual(church);
        await expect(getChurch(actor, church.id)).resolves.toEqual(church);
    });

    it("report an unknown Church as not found", async () => {
        const { actor } = await instanceAdministrator();
        await expect(resolveChurchContext(actor, { slug: "nowhere" })).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        await expect(getChurch(actor, "missing")).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
    });

    it("hide a Church from a login not linked to it: not found, never forbidden", async () => {
        const { actor: admin } = await instanceAdministrator();
        const church = await createChurch(admin, central);
        const { actor } = await regularLogin();

        await expect(resolveChurchContext(actor, { slug: church.slug })).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        await expect(getChurch(actor, church.id)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
    });
});

describe("createChurch names the first Church administrator", () => {
    /** The first administrator's Invitation token, from the link of the e-mail queued last. */
    async function invitationToken() {
        const url = (await queuedEmails()).at(-1)!.props.url as string;
        return url.slice(url.lastIndexOf("/") + 1);
    }

    /** The Church's People as its Instance administrator reads them (every filter). */
    async function peopleOf(actor: Actor, churchId: string) {
        const context = await resolveChurchContext(actor, { id: churchId });
        return (await listPersons(context, listPersonsQuery.parse({}))).data;
    }

    it("registers an e-mail with a login as a Person of the Church, invited as its administrator, linking nothing yet", async () => {
        const { actor } = await instanceAdministrator({ name: "Instance Admin" });
        const { actor: ana } = await regularLogin({ name: "Ana's own", email: "ana@example.com" });

        const church = await createChurch(actor, { ...central, administratorEmail: "ANA@example.com" });

        // Not tied to the Church before agreeing: it is out of the login's reach
        await expect(resolveChurchContext(ana, { id: church.id })).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        expect(await peopleOf(actor, church.id)).toEqual([
            expect.objectContaining({
                name: "Ana Souza",
                email: "ana@example.com",
                hasLogin: false,
                churchAdministrator: false,
                invitation: expect.objectContaining({ state: "pending", asChurchAdministrator: true }),
            }),
        ]);
        // One neutral e-mail, whether or not the address has a login, in the Church's language
        const emails = await queuedEmails();
        expect(emails).toEqual([expect.objectContaining({ template: "church-invite", to: "ana@example.com", locale: "pt-BR" })]);
        expect(emails[0]?.props).toMatchObject({ name: "Ana Souza", church: "IASD Central", inviter: "Instance Admin" });
    });

    it("creates no login for an unknown e-mail: the Person waits for the Invitation", async () => {
        const { actor } = await instanceAdministrator();

        const church = await createChurch(actor, central);

        expect((await listUsers(actor, listUsersQuery.parse({ search: "ana@example.com" }))).data).toEqual([]);
        expect(await peopleOf(actor, church.id)).toEqual([
            expect.objectContaining({ name: "Ana Souza", hasLogin: false, invitation: expect.objectContaining({ state: "pending" }) }),
        ]);
    });

    it("names the Person after the e-mail when no name is given", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurch(actor, {
            ...central,
            administratorEmail: "joao.silva@example.com",
            administratorName: undefined,
        });

        expect((await peopleOf(actor, church.id)).map(({ name }) => name)).toEqual(["joao.silva"]);
    });

    it("leaves the Church without an active administrator until the Invitation is accepted, then applies the role", async () => {
        const { actor } = await instanceAdministrator();
        const { actor: ana } = await regularLogin({ email: "ana@example.com" });
        const church = await createChurch(actor, central);

        const [listed] = (await listChurches(actor, listChurchesQuery.parse({ search: church.slug }))).data;
        expect(listed?.administratorCount).toBe(0);

        await acceptInvitation(ana, await invitationToken(), {});

        const context = await resolveChurchContext(ana, { id: church.id });
        expect(context.link?.churchAdministrator).toBe(true);
        expect(can(context, "church:administer")).toBe(true);
    });

    it("links the Instance administrator's own e-mail at once, with the role and no Invitation", async () => {
        const { login, actor } = await instanceAdministrator({ email: "me@example.com" });

        const church = await createChurch(actor, { ...central, administratorEmail: "ME@example.com" });

        const context = await resolveChurchContext(actor, { id: church.id });
        expect(context.link).toEqual({ id: expect.any(String), personId: login.personId, churchAdministrator: true });
        expect(await peopleOf(actor, church.id)).toEqual([
            expect.objectContaining({ id: login.personId, churchAdministrator: true, invitation: null }),
        ]);
        expect(await queuedEmails()).toEqual([]);
        const entries = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "church.administrator-self-name" }));
        expect(entries.data).toEqual([expect.objectContaining({ entityId: login.personId })]);
    });

    it("records the first administrator's Person, and the Invitation, in the audit logs", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurch(actor, central);
        const [person] = await peopleOf(actor, church.id);

        const created = await listAuditLogs(actor, listAuditLogsQuery.parse({ action: "church.create" }));
        expect(created.data).toEqual([
            expect.objectContaining({
                entityId: church.id,
                metadata: expect.objectContaining({ administratorPersonId: person!.id, invited: true }),
            }),
        ]);
        const context = await resolveChurchContext(actor, { id: church.id });
        const inChurch = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "person." }));
        expect(inChurch.data.map(({ action, entityId }) => [action, entityId]).sort()).toEqual([
            ["person.create", person!.id],
            ["person.invite", person!.id],
        ]);
    });

    it("leaves no Person nor e-mail behind when two Churches race for one slug", async () => {
        const { actor } = await instanceAdministrator();

        const results = await Promise.allSettled([
            createChurch(actor, { ...central, administratorEmail: "first@example.com" }),
            createChurch(actor, { ...central, administratorEmail: "second@example.com" }),
        ]);

        expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect(await db.person.count({ where: { userId: null } })).toBe(1);
        expect(await queuedEmails()).toHaveLength(1);
    });

    it("creates nothing when the slug is taken, not even the first administrator's Person", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, central);
        await expect(createChurch(actor, { ...central, administratorEmail: "other@example.com" })).rejects.toMatchObject({
            code: "CHURCH_SLUG_TAKEN",
        });

        expect(await db.person.count({ where: { email: "other@example.com" } })).toBe(0);
        expect(await queuedEmails()).toHaveLength(1);
    });
});

describe("Church context", () => {
    it("resolves by slug and by id for a linked login, with its standing", async () => {
        const church = await createChurchRow();
        const { login, actor } = await regularLogin();
        await linkLogin(login, church);

        const bySlug = await resolveChurchContext(actor, { slug: church.slug });
        const byId = await resolveChurchContext(actor, { id: church.id });
        expect(bySlug).toEqual(byId);
        expect(bySlug.link).toEqual({ id: expect.any(String), personId: login.personId, churchAdministrator: false });
        expect(can(bySlug, "church:view")).toBe(true);
        expect(can(bySlug, "church:administer")).toBe(false);
    });

    it.each([
        ["no Link", { linked: false, linkActive: true, churchActive: true }],
        ["an inactive Link", { linked: true, linkActive: false, churchActive: true }],
        ["an inactive Church", { linked: true, linkActive: true, churchActive: false }],
    ])("treats a Church as not found for a login with %s", async (_case, { linked, linkActive, churchActive }) => {
        const church = await createChurchRow({ active: churchActive });
        const { login, actor } = await regularLogin();
        if (linked) await linkLogin(login, church, { active: linkActive, churchAdministrator: true });

        await expect(resolveChurchContext(actor, { slug: church.slug })).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        await expect(resolveChurchContext(actor, { id: church.id })).rejects.toMatchObject({ status: 404 });
        await expect(getChurch(actor, church.id)).rejects.toMatchObject({ status: 404 });
    });

    it("lets an Instance administrator without a Link see any Church, inactive ones too, read-only", async () => {
        const church = await createChurchRow({ active: false });
        const { actor } = await instanceAdministrator();

        const context = await resolveChurchContext(actor, { slug: church.slug });
        expect(context.link).toBeNull();
        expect(can(context, "church:view")).toBe(true);
        expect(can(context, "church:administer")).toBe(false);
    });

    it("gives an Instance administrator who is the Church's administrator its full standing", async () => {
        const church = await createChurchRow();
        const { login, actor } = await instanceAdministrator();
        await linkLogin(login, church, { churchAdministrator: true });

        expect(can(await resolveChurchContext(actor, { id: church.id }), "church:administer")).toBe(true);
    });
});

describe("an API key's reach, Church by Church", () => {
    it("acts with its owner's standing: their own Church, not another one", async () => {
        const [own, other] = [await createChurchRow(), await createChurchRow()];
        const { login } = await regularLogin();
        await linkLogin(login, own);
        const key = apiKeyActorFor(login);

        const context = await resolveChurchContext(key, { id: own.id });
        expect(can(context, "church:view")).toBe(true);
        await expect(resolveChurchContext(key, { id: other.id })).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        expect((await listMyChurchContexts(key, myChurchContextsQuery.parse({}))).data.map((church) => church.id)).toEqual([own.id]);
    });

    it("is forbidden what its owner's role in the Church doesn't allow", async () => {
        const church = await createChurchRow();
        const { login } = await regularLogin();
        await linkLogin(login, church);
        const key = apiKeyActorFor(login);

        await expect(updateChurch(key, church.id, { name: "Renamed" })).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        await expect(listPersons(await resolveChurchContext(key, { id: church.id }), listPersonsQuery.parse({}))).rejects.toMatchObject({
            status: 403,
        });
    });

    it("runs the Church its owner administers, and only that one", async () => {
        const [own, other] = [await createChurchRow(), await createChurchRow()];
        const { login } = await regularLogin();
        await linkLogin(login, own, { churchAdministrator: true });
        const key = apiKeyActorFor(login);

        await expect(updateChurch(key, own.id, { name: "Renamed" })).resolves.toMatchObject({ name: "Renamed" });
        await expect(updateChurch(key, other.id, { name: "Renamed" })).rejects.toMatchObject({ status: 404 });
    });

    it("follows its owner's Link: once it is deactivated, the Church is gone for the key too", async () => {
        const church = await createChurchRow();
        const { login } = await regularLogin();
        const link = await linkLogin(login, church, { churchAdministrator: true });
        const key = apiKeyActorFor(login);
        await deactivateLink(link);

        await expect(resolveChurchContext(key, { id: church.id })).rejects.toMatchObject({ status: 404 });
    });

    it("gives an Instance administrator's key read-only access to a Church they don't run", async () => {
        const church = await createChurchRow();
        const { login } = await instanceAdministrator();
        const key = apiKeyActorFor(login, ["read"]);

        const context = await resolveChurchContext(key, { id: church.id });
        expect(can(context, "church:view")).toBe(true);
        expect(can(context, "church:administer")).toBe(false);
        await expect(updateChurch(key, church.id, { name: "Renamed" })).rejects.toMatchObject({ status: 403 });
    });
});

describe("Churches of a login", () => {
    it("lists only its active Churches with an active Link, in the Church list and in its own list", async () => {
        const { login, actor } = await regularLogin();
        const mine = await createChurchRow({ name: "Mine" });
        const led = await createChurchRow({ name: "Led" });
        await linkLogin(login, mine);
        await linkLogin(login, led, { churchAdministrator: true });
        await linkLogin(login, await createChurchRow({ name: "Left" }), { active: false });
        await linkLogin(login, await createChurchRow({ name: "Closed", active: false }));
        await createChurchRow({ name: "Elsewhere" });

        const list = await listChurches(actor, listChurchesQuery.parse({}));
        expect(list.data.map((church) => church.name)).toEqual(["Led", "Mine"]);
        expect(list.pagination.total).toBe(2);

        const own = await listMyChurchContexts(actor, myChurchContextsQuery.parse({}));
        expect(own.data.map(({ name, churchAdministrator }) => ({ name, churchAdministrator }))).toEqual([
            { name: "Led", churchAdministrator: true },
            { name: "Mine", churchAdministrator: false },
        ]);
    });

    it("gives an Instance administrator only the Churches they are linked to in their own list", async () => {
        const { login, actor } = await instanceAdministrator();
        await linkLogin(login, await createChurchRow({ name: "Mine" }));
        await createChurchRow({ name: "Elsewhere" });

        expect((await listMyChurchContexts(actor, myChurchContextsQuery.parse({}))).data.map((church) => church.name)).toEqual(["Mine"]);
    });

    it("counts each Church's active administrators in the Church list", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurchRow();
        await linkLogin(await createLogin(), church, { churchAdministrator: true });
        await linkLogin(await createLogin(), church, { churchAdministrator: true, active: false });
        await linkLogin(await createLogin(), church);

        const [listed] = (await listChurches(actor, listChurchesQuery.parse({}))).data;
        expect(listed?.administratorCount).toBe(1);
    });
});

describe("last-used Church", () => {
    const visit = async (actor: Parameters<typeof resolveChurchContext>[0], church: { id: string }) =>
        openChurch(await resolveChurchContext(actor, { id: church.id }));

    it("lands a login with no Church nowhere", async () => {
        const { actor } = await regularLogin();
        await expect(landingChurch(actor)).resolves.toBeNull();
    });

    it("lands on the first Church by name until one is opened", async () => {
        const { login, actor } = await regularLogin();
        await linkLogin(login, await createChurchRow({ name: "Vila Nova" }));
        await linkLogin(login, await createChurchRow({ name: "Central" }));

        expect((await landingChurch(actor))?.name).toBe("Central");
    });

    it("lands on the Church opened last", async () => {
        const { login, actor } = await regularLogin();
        const central = await createChurchRow({ name: "Central" });
        const vilaNova = await createChurchRow({ name: "Vila Nova" });
        await linkLogin(login, central);
        await linkLogin(login, vilaNova);

        await visit(actor, vilaNova);
        expect((await landingChurch(actor))?.name).toBe("Vila Nova");
        await visit(actor, central);
        expect((await landingChurch(actor))?.name).toBe("Central");
        // Switching back within seconds still counts: the last one opened wins, however quickly
        await visit(actor, vilaNova);
        expect((await landingChurch(actor))?.name).toBe("Vila Nova");

        const own = await listMyChurchContexts(actor, myChurchContextsQuery.parse({}));
        const lastUsed = Object.fromEntries(own.data.map((church) => [church.name, church.lastUsedAt]));
        expect(lastUsed["Vila Nova"]).toBeInstanceOf(Date);
        expect(lastUsed["Vila Nova"]!.getTime()).toBeGreaterThan(lastUsed.Central!.getTime());
    });

    it.each([
        ["its Link was deactivated", { linkActive: false, churchActive: true }],
        ["the Church was deactivated", { linkActive: true, churchActive: false }],
    ])("ignores the last-used Church once %s", async (_case, { linkActive, churchActive }) => {
        const { login, actor } = await regularLogin();
        const central = await createChurchRow({ name: "Central" });
        const vilaNova = await createChurchRow({ name: "Vila Nova" });
        await linkLogin(login, central);
        const link = await linkLogin(login, vilaNova);
        await visit(actor, vilaNova);

        if (!linkActive) await deactivateLink(link);
        if (!churchActive) await deactivateChurchRow(vilaNova);

        expect((await landingChurch(actor))?.name).toBe("Central");
    });

    it("records nothing when an Instance administrator opens a Church they aren't linked to", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurchRow();

        await visit(actor, church);
        await expect(landingChurch(actor)).resolves.toBeNull();
    });
});

describe("updateChurch", () => {
    const settings = { name: "IASD Vila Nova", timeZone: "America/Manaus", country: "BR", defaultLanguage: "es-419" } as const;

    async function administeredChurch() {
        const church = await createChurchRow();
        const { login, actor } = await regularLogin();
        await linkLogin(login, church, { churchAdministrator: true });
        return { church, actor };
    }

    it("lets a Church administrator change the name, time zone, country and default language", async () => {
        const { church, actor } = await administeredChurch();

        const updated = await updateChurch(actor, church.id, settings);

        expect(updated).toMatchObject({ ...settings, slug: church.slug, active: true });
        await expect(getChurch(actor, church.id)).resolves.toEqual(updated);
    });

    it("changes only the fields sent", async () => {
        const { church, actor } = await administeredChurch();

        const updated = await updateChurch(actor, church.id, { defaultLanguage: "en" });

        expect(updated).toMatchObject({ name: church.name, timeZone: church.timeZone, country: church.country, defaultLanguage: "en" });
    });

    it("refuses the slug to a Church administrator, changing nothing", async () => {
        const { church, actor } = await administeredChurch();

        await expect(updateChurch(actor, church.id, { ...settings, slug: "new-slug" })).rejects.toMatchObject({
            status: 403,
            code: "FORBIDDEN",
        });
        await expect(getChurch(actor, church.id)).resolves.toMatchObject({ name: church.name, slug: church.slug });
    });

    it("lets a Church administrator send back the slug it already has, as a whole GET body would", async () => {
        const { church, actor } = await administeredChurch();

        await expect(updateChurch(actor, church.id, { ...settings, slug: church.slug })).resolves.toMatchObject({
            ...settings,
            slug: church.slug,
        });
    });

    it("lets an Instance administrator change the slug: the Church moves, the old slug leads nowhere", async () => {
        const church = await createChurchRow();
        const { actor } = await instanceAdministrator();

        const updated = await updateChurch(actor, church.id, { slug: "iasd-renamed" });

        expect(updated.slug).toBe("iasd-renamed");
        await expect(resolveChurchContext(actor, { slug: "iasd-renamed" })).resolves.toMatchObject({ church: { id: church.id } });
        await expect(resolveChurchContext(actor, { slug: church.slug })).rejects.toMatchObject({ status: 404 });
    });

    it("applies the creation's slug rules to a changed slug", async () => {
        const taken = await createChurchRow({ slug: "iasd-taken" });
        const church = await createChurchRow();
        const { actor } = await instanceAdministrator();

        await expect(updateChurch(actor, church.id, { slug: taken.slug })).rejects.toMatchObject({
            status: 409,
            code: "CHURCH_SLUG_TAKEN",
        });
        await expect(updateChurch(actor, church.id, { slug: "Bad Slug" })).rejects.toMatchObject({
            status: 400,
            code: "CHURCH_SLUG_INVALID",
        });
        await expect(updateChurch(actor, church.id, { slug: "settings" })).rejects.toMatchObject({
            status: 400,
            code: "CHURCH_SLUG_RESERVED",
        });
        // Sending the slug it already has is no change, not a collision with itself
        await expect(updateChurch(actor, church.id, { slug: church.slug })).resolves.toMatchObject({ slug: church.slug });
    });

    it("keeps the settings read-only for an Instance administrator who isn't the Church's administrator", async () => {
        const church = await createChurchRow();
        const { actor } = await instanceAdministrator();

        await expect(updateChurch(actor, church.id, settings)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    });

    it("lets an Instance administrator who is also the Church's administrator change settings and slug together", async () => {
        const church = await createChurchRow();
        const { login, actor } = await instanceAdministrator();
        await linkLogin(login, church, { churchAdministrator: true });

        await expect(updateChurch(actor, church.id, { ...settings, slug: "iasd-both" })).resolves.toMatchObject({
            ...settings,
            slug: "iasd-both",
        });
    });

    it("is forbidden to a linked login without the role and not found for a stranger", async () => {
        const church = await createChurchRow();
        const linked = await regularLogin();
        await linkLogin(linked.login, church);
        const stranger = await regularLogin();

        await expect(updateChurch(linked.actor, church.id, settings)).rejects.toMatchObject({ status: 403 });
        // Even a change of nothing: the settings aren't theirs to touch
        await expect(updateChurch(linked.actor, church.id, {})).rejects.toMatchObject({ status: 403 });
        await expect(updateChurch(stranger.actor, church.id, settings)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
    });

    it("fails on a stale version and succeeds on the current one", async () => {
        const { church, actor } = await administeredChurch();
        const current = await getChurch(actor, church.id);

        await expect(updateChurch(actor, church.id, settings, new Date(current.updatedAt.getTime() - 1000))).rejects.toMatchObject({
            status: 412,
        });
        await expect(getChurch(actor, church.id)).resolves.toMatchObject({ name: church.name });
        await expect(updateChurch(actor, church.id, settings, current.updatedAt)).resolves.toMatchObject(settings);
    });

    it("records settings in the Church's audit log and a slug change in the instance-level one", async () => {
        const church = await createChurchRow({ slug: "iasd-before" });
        const { login, actor } = await instanceAdministrator();
        await linkLogin(login, church, { churchAdministrator: true });

        await updateChurch(actor, church.id, { name: "IASD Renamed", slug: "iasd-after" });

        const context = await resolveChurchContext(actor, { id: church.id });
        expect((await listChurchAuditLogs(context, listAuditLogsQuery.parse({}))).data).toEqual([
            expect.objectContaining({
                action: "church.update",
                entity: "church",
                entityId: church.id,
                user: expect.objectContaining({ id: actor.userId }),
                metadata: { name: "IASD Renamed" },
            }),
        ]);
        expect((await listAuditLogs(actor, listAuditLogsQuery.parse({ action: "church.slug-change" }))).data).toEqual([
            expect.objectContaining({ entityId: church.id, metadata: { slug: "iasd-after", previousSlug: "iasd-before" } }),
        ]);
    });
});

describe("the Data protection contact", () => {
    const contact = { name: "Secretaria da igreja", email: " Secretaria@Example.com ", phone: "(11) 98765-4321" };

    async function administeredChurch() {
        const church = await createChurchRow({ country: "BR" });
        const { login, actor } = await regularLogin();
        await linkLogin(login, church, { churchAdministrator: true });
        return { church, actor };
    }

    const churchLog = async (actor: Actor, churchId: string) =>
        (await listChurchAuditLogs(await resolveChurchContext(actor, { id: churchId }), listAuditLogsQuery.parse({}))).data;

    it("is null until a Church administrator sets it", async () => {
        const { church, actor } = await administeredChurch();

        await expect(getChurch(actor, church.id)).resolves.toMatchObject({ dataProtectionContact: null });
    });

    it("is set by a Church administrator, the e-mail lowercased and the phone typed national stored in E.164", async () => {
        const { church, actor } = await administeredChurch();

        const updated = await updateChurch(actor, church.id, { dataProtectionContact: contact });

        const expected = { name: "Secretaria da igreja", email: "secretaria@example.com", phone: "+5511987654321" };
        expect(updated.dataProtectionContact).toEqual(expected);
        await expect(getChurch(actor, church.id)).resolves.toMatchObject({ dataProtectionContact: expected });
    });

    it("takes no phone, and is replaced whole: a change without the phone drops it", async () => {
        const { church, actor } = await administeredChurch();
        await updateChurch(actor, church.id, { dataProtectionContact: contact });

        const updated = await updateChurch(actor, church.id, { dataProtectionContact: { name: "Ana Souza", email: "ana@example.com" } });

        expect(updated.dataProtectionContact).toEqual({ name: "Ana Souza", email: "ana@example.com", phone: null });
    });

    it("refuses an invalid phone, changing nothing", async () => {
        const { church, actor } = await administeredChurch();

        await expect(updateChurch(actor, church.id, { dataProtectionContact: { ...contact, phone: "123" } })).rejects.toMatchObject({
            status: 400,
            code: "PHONE_INVALID",
        });
        await expect(getChurch(actor, church.id)).resolves.toMatchObject({ dataProtectionContact: null });
    });

    it("is audited as church.dataProtectionContact.update with the changed field names, never their values", async () => {
        const { church, actor } = await administeredChurch();
        await updateChurch(actor, church.id, { dataProtectionContact: contact });

        await updateChurch(actor, church.id, { dataProtectionContact: { ...contact, phone: null } });

        expect(await churchLog(actor, church.id)).toEqual([
            expect.objectContaining({
                action: "church.dataProtectionContact.update",
                entityId: church.id,
                metadata: { fields: ["phone"] },
            }),
            expect.objectContaining({
                action: "church.dataProtectionContact.update",
                entityId: church.id,
                user: expect.objectContaining({ id: actor.userId }),
                metadata: { fields: ["name", "email", "phone"] },
            }),
        ]);
    });

    it("changes nothing when sent as it already is", async () => {
        const { church, actor } = await administeredChurch();
        const first = await updateChurch(actor, church.id, { dataProtectionContact: contact });

        const again = await updateChurch(actor, church.id, { dataProtectionContact: contact });

        expect(again.updatedAt).toEqual(first.updatedAt);
        expect(await churchLog(actor, church.id)).toHaveLength(1);
    });

    it("is set together with other settings, each audited on its own", async () => {
        const { church, actor } = await administeredChurch();

        await updateChurch(actor, church.id, { name: "IASD Renamed", dataProtectionContact: contact });

        expect((await churchLog(actor, church.id)).map(({ action }) => action).sort()).toEqual([
            "church.dataProtectionContact.update",
            "church.update",
        ]);
    });

    it("is the Church administrators' only", async () => {
        const { church } = await administeredChurch();
        const linked = await regularLogin();
        await linkLogin(linked.login, church);
        const { actor: instance } = await instanceAdministrator();

        for (const actor of [linked.actor, instance]) {
            await expect(updateChurch(actor, church.id, { dataProtectionContact: contact })).rejects.toMatchObject({ status: 403 });
        }
        await expect(getChurch(instance, church.id)).resolves.toMatchObject({ dataProtectionContact: null });
    });
});

describe("an Instance administrator's visit", () => {
    const visits = async (actor: Parameters<typeof resolveChurchContext>[0], church: { id: string }) =>
        (
            await listChurchAuditLogs(
                await resolveChurchContext(actor, { id: church.id }),
                listAuditLogsQuery.parse({ action: "church.visit" }),
            )
        ).data;

    it("is recorded in the Church's audit log once per session", async () => {
        const church = await createChurchRow();
        const { login } = await instanceAdministrator();
        const morning = { ...actorFor(login), sessionId: "session-morning" };
        const evening = { ...actorFor(login), sessionId: "session-evening" };

        await openChurch(await resolveChurchContext(morning, { id: church.id }));
        await openChurch(await resolveChurchContext(morning, { id: church.id }));
        expect(await visits(morning, church)).toEqual([expect.objectContaining({ user: expect.objectContaining({ id: login.id }) })]);

        await openChurch(await resolveChurchContext(evening, { id: church.id }));
        expect(await visits(morning, church)).toHaveLength(2);
    });

    it("is recorded once even when the session opens several pages at the same time", async () => {
        const church = await createChurchRow();
        const { login } = await instanceAdministrator();
        const actor = { ...actorFor(login), sessionId: "session-tabs" };

        const context = await resolveChurchContext(actor, { id: church.id });
        await Promise.all([openChurch(context), openChurch(context), openChurch(context)]);
        expect(await visits(actor, church)).toHaveLength(1);
    });

    it("isn't recorded when they are linked to the Church", async () => {
        const church = await createChurchRow();
        const { login, actor } = await instanceAdministrator();
        await linkLogin(login, church, { churchAdministrator: true });

        await openChurch(await resolveChurchContext({ ...actor, sessionId: "session" }, { id: church.id }));
        expect(await visits(actor, church)).toEqual([]);
    });

    it("never shows up in another Church's log", async () => {
        const visited = await createChurchRow();
        const other = await createChurchRow();
        const { actor } = await instanceAdministrator();

        await openChurch(await resolveChurchContext({ ...actor, sessionId: "session" }, { id: visited.id }));
        expect(await visits(actor, other)).toEqual([]);
    });
});

describe("deactivating, reactivating and deleting a Church", () => {
    /** A Church with an administrator and a member, each also tied to another Church they land on otherwise. */
    async function populatedChurch() {
        const church = await createChurchRow({ name: "Vila Nova" });
        const admin = await regularLogin();
        const member = await regularLogin();
        await linkLogin(admin.login, church, { churchAdministrator: true });
        await linkLogin(member.login, church);
        await openChurch(await resolveChurchContext(member.actor, { id: church.id }));
        return { church, admin, member };
    }

    it("hides a deactivated Church from its people, data intact, and brings it back on reactivation", async () => {
        const { church, admin, member } = await populatedChurch();
        const { actor } = await instanceAdministrator();

        await expect(updateChurch(actor, church.id, { active: false })).resolves.toMatchObject({ active: false });

        for (const someone of [admin, member]) {
            await expect(resolveChurchContext(someone.actor, { id: church.id })).rejects.toMatchObject({ status: 404 });
            expect((await listMyChurchContexts(someone.actor, myChurchContextsQuery.parse({}))).data).toEqual([]);
            await expect(landingChurch(someone.actor)).resolves.toBeNull();
        }
        expect((await listChurches(actor, listChurchesQuery.parse({}))).data).toEqual([
            expect.objectContaining({ id: church.id, active: false, administratorCount: 1 }),
        ]);

        await updateChurch(actor, church.id, { active: true });
        await expect(resolveChurchContext(admin.actor, { id: church.id })).resolves.toMatchObject({ link: { churchAdministrator: true } });
        await expect(landingChurch(member.actor)).resolves.toMatchObject({ id: church.id });
    });

    it("records deactivation and reactivation in the instance-level audit log", async () => {
        const { church } = await populatedChurch();
        const { actor } = await instanceAdministrator();

        await updateChurch(actor, church.id, { active: false });
        await updateChurch(actor, church.id, { active: true });

        const entries = await listAuditLogs(actor, listAuditLogsQuery.parse({ entityId: church.id, sort: "createdAt:asc" }));
        expect(entries.data.map((entry) => entry.action)).toEqual(["church.deactivate", "church.reactivate"]);
    });

    it("still lets an Instance administrator name administrators in a deactivated Church, to rescue it before reactivating", async () => {
        const { church, member } = await populatedChurch();
        const { login, actor } = await instanceAdministrator();
        await updateChurch(actor, church.id, { active: false });
        const context = await resolveChurchContext(actor, { id: church.id });

        await expect(updatePerson(context, member.login.personId, { churchAdministrator: true })).resolves.toMatchObject({
            churchAdministrator: true,
        });
        await expect(updatePerson(context, login.personId, { churchAdministrator: true })).resolves.toMatchObject({
            churchAdministrator: true,
        });
        // Their people still can't reach it until it is reactivated
        await expect(resolveChurchContext(member.actor, { id: church.id })).rejects.toMatchObject({ status: 404 });
    });

    it("is the Instance administrator's alone: a Church administrator can neither deactivate nor delete their Church", async () => {
        const { church, admin } = await populatedChurch();

        await expect(updateChurch(admin.actor, church.id, { active: false })).rejects.toMatchObject({ status: 403 });
        await expect(deleteChurch(admin.actor, church.id, { name: church.name })).rejects.toMatchObject({ status: 403 });
        await expect(resolveChurchContext(admin.actor, { id: church.id })).resolves.toMatchObject({ church: { active: true } });
    });

    it("refuses to delete through an API key: an irreversible act needs a signed-in session", async () => {
        const { church } = await populatedChurch();
        const { actor } = await instanceAdministrator();

        await expect(deleteChurch({ ...actor, via: "apiKey" }, church.id, { name: church.name })).rejects.toMatchObject({
            status: 403,
            code: "SESSION_REQUIRED",
        });
    });

    it("refuses to delete when the name typed isn't the Church's, deleting nothing", async () => {
        const { church } = await populatedChurch();
        const { actor } = await instanceAdministrator();

        await expect(deleteChurch(actor, church.id, { name: "vila nova" })).rejects.toMatchObject({
            status: 400,
            code: "CHURCH_NAME_MISMATCH",
        });
        await expect(getChurch(actor, church.id)).resolves.toMatchObject({ id: church.id });
    });

    it("deletes logically: the Church is gone for everyone, its rows stay, and an instance-level entry keeps its name", async () => {
        const { church, admin, member } = await populatedChurch();
        const { actor } = await instanceAdministrator();
        await updateChurch(admin.actor, church.id, { timeZone: "America/Manaus" });
        const other = await createChurchRow({ name: "Central" });
        await linkLogin(member.login, other);

        await deleteChurch(actor, church.id, { name: " Vila Nova " });

        // Gone for everyone, the Instance administrator included
        await expect(getChurch(actor, church.id)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        await expect(resolveChurchContext(admin.actor, { slug: church.slug })).rejects.toMatchObject({ status: 404 });
        await expect(resolveChurchContext(member.actor, { id: church.id })).rejects.toMatchObject({ status: 404 });
        await expect(resolveChurchContext(await apiKeyActorFor(admin.login), { id: church.id })).rejects.toMatchObject({ status: 404 });
        expect((await listChurches(actor, listChurchesQuery.parse({}))).data.map((c) => c.id)).toEqual([other.id]);
        await expect(deleteChurch(actor, church.id, { name: "Vila Nova" })).rejects.toMatchObject({ status: 404 });
        expect((await listMyChurchContexts(admin.actor, myChurchContextsQuery.parse({}))).pagination.total).toBe(0);
        expect((await listMyChurchContexts(member.actor, myChurchContextsQuery.parse({}))).data.map((c) => c.id)).toEqual([other.id]);
        await expect(landingChurch(admin.actor)).resolves.toBeNull();
        await expect(landingChurch(member.actor)).resolves.toMatchObject({ id: other.id });
        const deleted = await listAuditLogs(actor, listAuditLogsQuery.parse({ entityId: church.id }));
        expect(deleted.data).toEqual([
            expect.objectContaining({ action: "church.delete", metadata: expect.objectContaining({ name: "Vila Nova" }) }),
        ]);

        // ADR 0004: the Church and its audit log remain in the database, its people's data doesn't. Read straight from
        // it: no service can reach a deleted row any more
        await expect(db.church.findUnique({ where: { id: church.id }, select: { deletedAt: true } })).resolves.toEqual({
            deletedAt: expect.any(Date),
        });
        await expect(db.auditLog.count({ where: { churchId: church.id } })).resolves.toBeGreaterThan(0);
    });

    it("removes every Link in it with the Church, erasing its people's data and sending no events", async () => {
        const { church, admin, member } = await populatedChurch();
        const { actor } = await instanceAdministrator();
        const context = await resolveChurchContext(admin.actor, { id: church.id });
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["person.updated", "person.removed"],
        });
        const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        const davi = await registerPerson(context, { name: "Davi Lima", phone: "+5511988887777", ministryIds: [sound.id] });
        await updatePerson(context, davi.id, { churchOffice: "Deacon" });
        await addMinistryPerson(context, sound.id, { personId: member.login.personId });
        const other = await createChurchRow({ name: "Central" });
        const elsewhere = await linkLogin(member.login, other);
        const deliveries = await db.webhookDelivery.count({ where: { endpointId: endpoint.id } });

        await deleteChurch(actor, church.id, { name: "Vila Nova" });

        expect(await db.link.count({ where: { churchId: church.id } })).toBe(0);
        expect(await db.person.count({ where: { id: davi.id } })).toBe(0);
        expect(await db.ministryPerson.count({ where: { ministryId: sound.id } })).toBe(0);
        // Logins keep their Person and their other Churches
        expect(await db.link.findMany({ where: { personId: member.login.personId }, select: { id: true } })).toEqual([
            { id: elsewhere.id },
        ]);
        expect(await db.person.count({ where: { id: admin.login.personId } })).toBe(1);
        // The deliveries naming its people go; no event is sent (a deleted Church delivers nothing)
        expect(deliveries).toBeGreaterThan(0);
        expect(await db.webhookDelivery.count({ where: { endpointId: endpoint.id } })).toBe(0);
        // The Church row, its Ministries and its audit log stay, with each removal recorded
        expect(await db.ministry.count({ where: { id: sound.id } })).toBe(1);
        const removals = await db.auditLog.findMany({
            where: { churchId: church.id, action: "link.remove" },
            select: { entityId: true, userId: true, metadata: true },
        });
        expect(removals).toHaveLength(3);
        expect(removals).toEqual(
            expect.arrayContaining([{ entityId: davi.id, userId: actor.userId, metadata: { reason: "churchDeletion" } }]),
        );
    });

    it("frees a deleted Church's slug for a new Church or another Church's new slug", async () => {
        const { church } = await populatedChurch();
        const { actor } = await instanceAdministrator();
        const other = await createChurchRow({ name: "Central" });
        await deleteChurch(actor, church.id, { name: "Vila Nova" });

        const recreated = await createChurch(actor, {
            ...central,
            name: "Vila Nova",
            slug: church.slug,
            administratorEmail: "a@example.com",
        });
        expect(recreated).toMatchObject({ slug: church.slug });
        await deleteChurch(actor, recreated.id, { name: "Vila Nova" });
        await expect(updateChurch(actor, other.id, { slug: church.slug })).resolves.toMatchObject({ slug: church.slug });
        // Among Churches not deleted the slug is still unique
        await expect(createChurch(actor, { ...central, slug: church.slug, administratorEmail: "b@example.com" })).rejects.toMatchObject({
            status: 409,
            code: "CHURCH_SLUG_TAKEN",
        });
    });
});
