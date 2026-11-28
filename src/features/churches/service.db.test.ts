import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs, listChurchAuditLogs } from "@/features/audit/service";
import { listMinistriesQuery } from "@/features/ministries/schemas";
import { listMinistries } from "@/features/ministries/service";
import { listUsersQuery } from "@/features/users/schemas";
import { listUsers } from "@/features/users/service";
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
} from "@/test/db/factories";
import { type CreateChurchInput, createChurchSchema, listChurchLoginsQuery, listChurchesQuery, myChurchesQuery } from "./schemas";
import {
    createChurch,
    deleteChurch,
    getChurch,
    getChurchLogin,
    inviteToChurch,
    landingChurch,
    listChurchLogins,
    listChurches,
    listMyChurches,
    openChurch,
    resolveChurchContext,
    updateChurch,
    updateChurchLogin,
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
    it("links an e-mail that already has a login, at once and without an invitation", async () => {
        const { actor } = await instanceAdministrator();
        const { login, actor: ana } = await regularLogin({ email: "ana@example.com" });

        const church = await createChurch(actor, { ...central, administratorEmail: "ANA@example.com" });

        const context = await resolveChurchContext(ana, { slug: church.slug });
        expect(context.church.id).toBe(church.id);
        expect(context.link).toEqual({ id: expect.any(String), personId: login.personId, churchAdministrator: true });
        expect(can(context, "church:administer")).toBe(true);
        expect(login.id).toBe(ana.userId);
        expect(await queuedJobs("email.send")).toEqual([]);
    });

    it("invites an unknown e-mail in the Church's language and links the new login", async () => {
        const { actor } = await instanceAdministrator({ name: "Instance Admin" });

        const church = await createChurch(actor, central);

        const emails = await queuedJobs("email.send");
        expect(emails).toEqual([expect.objectContaining({ template: "invite", to: "ana@example.com", locale: "pt-BR" })]);
        expect(emails[0]?.props).toMatchObject({ name: "Ana Souza", inviter: "Instance Admin" });

        const [invited] = (await listUsers(actor, listUsersQuery.parse({ search: "ana@example.com" }))).data;
        expect(invited).toMatchObject({ name: "Ana Souza", role: "user" });
        const context = await resolveChurchContext(actorFor({ id: invited!.id, role: "user" }), { id: church.id });
        expect(context.link).toEqual({ id: expect.any(String), personId: expect.any(String), churchAdministrator: true });
    });

    it("names an invited login after its e-mail when no name is given", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, { ...central, administratorEmail: "joao.silva@example.com", administratorName: undefined });

        const [invited] = (await listUsers(actor, listUsersQuery.parse({ search: "joao.silva@example.com" }))).data;
        expect(invited?.name).toBe("joao.silva");
    });

    it("records who was named, and the invitation, in the audit log", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurch(actor, central);
        const [invited] = (await listUsers(actor, listUsersQuery.parse({ search: "ana@example.com" }))).data;

        const entries = await listAuditLogs(actor, listAuditLogsQuery.parse({}));
        expect(entries.data).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    action: "church.create",
                    entityId: church.id,
                    metadata: expect.objectContaining({ administratorId: invited!.id, invited: true }),
                }),
                expect.objectContaining({ action: "user.invite", entityId: invited!.id }),
            ]),
        );
    });

    it("leaves no invited login behind when two Churches race for one slug", async () => {
        const { actor } = await instanceAdministrator();

        const results = await Promise.allSettled([
            createChurch(actor, { ...central, administratorEmail: "first@example.com" }),
            createChurch(actor, { ...central, administratorEmail: "second@example.com" }),
        ]);

        expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
        const logins = await Promise.all(
            ["first@example.com", "second@example.com"].map(
                async (email) => (await listUsers(actor, listUsersQuery.parse({ search: email }))).data,
            ),
        );
        expect(logins.flat()).toHaveLength(1);
        expect(await queuedJobs("email.send")).toHaveLength(1);
    });

    it("creates nothing when the slug is taken, not even the invited login", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, central);
        await expect(createChurch(actor, { ...central, administratorEmail: "other@example.com" })).rejects.toMatchObject({
            code: "CHURCH_SLUG_TAKEN",
        });

        const users = await listUsers(actor, listUsersQuery.parse({ search: "other@example.com" }));
        expect(users.data).toEqual([]);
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
        expect((await listMyChurches(key, myChurchesQuery.parse({}))).data.map((church) => church.id)).toEqual([own.id]);
    });

    it("is forbidden what its owner's role in the Church doesn't allow", async () => {
        const church = await createChurchRow();
        const { login } = await regularLogin();
        await linkLogin(login, church);
        const key = apiKeyActorFor(login);

        await expect(updateChurch(key, church.id, { name: "Renamed" })).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        await expect(
            listChurchLogins(await resolveChurchContext(key, { id: church.id }), listChurchLoginsQuery.parse({})),
        ).rejects.toMatchObject({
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

        const own = await listMyChurches(actor, myChurchesQuery.parse({}));
        expect(own.data.map(({ name, churchAdministrator }) => ({ name, churchAdministrator }))).toEqual([
            { name: "Led", churchAdministrator: true },
            { name: "Mine", churchAdministrator: false },
        ]);
    });

    it("gives an Instance administrator only the Churches they are linked to in their own list", async () => {
        const { login, actor } = await instanceAdministrator();
        await linkLogin(login, await createChurchRow({ name: "Mine" }));
        await createChurchRow({ name: "Elsewhere" });

        expect((await listMyChurches(actor, myChurchesQuery.parse({}))).data.map((church) => church.name)).toEqual(["Mine"]);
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

        const own = await listMyChurches(actor, myChurchesQuery.parse({}));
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

describe("Church logins", () => {
    const loginsQuery = listChurchLoginsQuery.parse({});

    /** A Church run by one administrator, as an actor and their context. */
    async function runChurch() {
        const church = await createChurchRow();
        const admin = await regularLogin({ name: "Ana Admin" });
        await linkLogin(admin.login, church, { churchAdministrator: true });
        return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
    }

    const contextOf = (actor: Parameters<typeof resolveChurchContext>[0], church: { id: string }) =>
        resolveChurchContext(actor, { id: church.id });

    it("lists who has access, inactive Links included, searchable and sorted by name", async () => {
        const { church, context } = await runChurch();
        await linkLogin(await createLogin({ name: "Bruno", email: "bruno@example.com" }), church);
        await deactivateLink(await linkLogin(await createLogin({ name: "Carla" }), church));
        await linkLogin(await createLogin({ name: "Elsewhere" }), await createChurchRow());

        const all = await listChurchLogins(context, loginsQuery);
        expect(all.data.map(({ name, churchAdministrator, active }) => ({ name, churchAdministrator, active }))).toEqual([
            { name: "Ana Admin", churchAdministrator: true, active: true },
            { name: "Bruno", churchAdministrator: false, active: true },
            { name: "Carla", churchAdministrator: false, active: false },
        ]);
        expect(all.pagination.total).toBe(3);
        expect((await listChurchLogins(context, listChurchLoginsQuery.parse({ search: "BRUNO@" }))).data.map((l) => l.name)).toEqual([
            "Bruno",
        ]);
        expect(
            (await listChurchLogins(context, listChurchLoginsQuery.parse({ sort: "name:desc", pageSize: 1 }))).data.map((l) => l.name),
        ).toEqual(["Carla"]);
    });

    it("hides the list from a linked login without the role, and shows it to an Instance administrator", async () => {
        const { church } = await runChurch();
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const { actor } = await instanceAdministrator();

        await expect(listChurchLogins(await contextOf(member.actor, church), loginsQuery)).rejects.toMatchObject({ status: 403 });
        expect((await listChurchLogins(await contextOf(actor, church), loginsQuery)).pagination.total).toBe(2);
    });

    describe("inviting", () => {
        it("links an e-mail that has a login, at once and without an e-mail", async () => {
            const { church, context } = await runChurch();
            const existing = await createLogin({ email: "maria@example.com" });

            const login = await inviteToChurch(context, { email: "Maria@Example.com" });

            expect(login).toMatchObject({ id: existing.id, churchAdministrator: false, active: true });
            expect(await queuedJobs("email.send")).toEqual([]);
            await expect(resolveChurchContext(actorFor(existing), { id: church.id })).resolves.toMatchObject({
                link: { churchAdministrator: false },
            });
        });

        it("invites an unknown e-mail in the Church's language and links the new login", async () => {
            const { church, context } = await runChurch();

            const login = await inviteToChurch(context, { email: "novo@example.com", name: "Novo" });

            expect(login).toMatchObject({ name: "Novo", email: "novo@example.com", active: true, churchAdministrator: false });
            expect(await queuedJobs("email.send")).toEqual([
                expect.objectContaining({ to: "novo@example.com", locale: church.defaultLanguage }),
            ]);
        });

        it("reactivates a deactivated Link, without its old role", async () => {
            const { church, context } = await runChurch();
            const former = await createLogin();
            await deactivateLink(await linkLogin(former, church, { churchAdministrator: true }));

            await expect(inviteToChurch(context, { email: former.email })).resolves.toMatchObject({
                active: true,
                churchAdministrator: false,
            });
        });

        it("refuses a login already active in the Church", async () => {
            const { admin, context } = await runChurch();

            await expect(inviteToChurch(context, { email: admin.login.email })).rejects.toMatchObject({
                status: 409,
                code: "CHURCH_LOGIN_EXISTS",
            });
        });

        it("is the Church administrators' alone: not a linked login's, not a read-only Instance administrator's", async () => {
            const { church } = await runChurch();
            const member = await regularLogin();
            await linkLogin(member.login, church);
            const { actor } = await instanceAdministrator();

            for (const someone of [member.actor, actor]) {
                await expect(inviteToChurch(await contextOf(someone, church), { email: "x@example.com" })).rejects.toMatchObject({
                    status: 403,
                });
            }
        });
    });

    describe("naming and removing Church administrators", () => {
        it("lets a Church administrator name another, and either remove themselves afterwards", async () => {
            const { church, admin, context } = await runChurch();
            const bruno = await createLogin();
            await linkLogin(bruno, church);

            await expect(updateChurchLogin(context, bruno.id, { churchAdministrator: true })).resolves.toMatchObject({
                churchAdministrator: true,
            });
            await expect(updateChurchLogin(context, admin.login.id, { churchAdministrator: false })).resolves.toMatchObject({
                churchAdministrator: false,
            });
            // No longer an administrator: the role is gone with their own standing
            await expect(listChurchLogins(await contextOf(admin.actor, church), loginsQuery)).rejects.toMatchObject({ status: 403 });
        });

        it("never leaves a Church without an active administrator, for any actor", async () => {
            const { church, admin, context } = await runChurch();
            const { login, actor } = await instanceAdministrator();
            await linkLogin(login, church);
            const instance = await contextOf(actor, church);

            for (const [who, input] of [
                [context, { churchAdministrator: false }],
                [context, { active: false }],
                [instance, { churchAdministrator: false }],
            ] as const) {
                await expect(updateChurchLogin(who, admin.login.id, input)).rejects.toMatchObject({
                    status: 409,
                    code: "LAST_CHURCH_ADMINISTRATOR",
                });
            }
            await expect(listChurchLogins(context, loginsQuery)).resolves.toMatchObject({
                data: expect.arrayContaining([expect.objectContaining({ churchAdministrator: true })]),
            });
        });

        it("lets an Instance administrator name and remove administrators in any Church", async () => {
            const { church, admin } = await runChurch();
            const bruno = await createLogin();
            await linkLogin(bruno, church);
            const instance = await contextOf((await instanceAdministrator()).actor, church);

            await updateChurchLogin(instance, bruno.id, { churchAdministrator: true });
            await expect(updateChurchLogin(instance, admin.login.id, { churchAdministrator: false })).resolves.toMatchObject({
                churchAdministrator: false,
            });
        });

        it("refuses the role to a linked login without it and to a deactivated Link", async () => {
            const { church, context } = await runChurch();
            const member = await regularLogin();
            await linkLogin(member.login, church);
            const former = await createLogin();
            await deactivateLink(await linkLogin(former, church));

            await expect(
                updateChurchLogin(await contextOf(member.actor, church), member.login.id, { churchAdministrator: true }),
            ).rejects.toMatchObject({ status: 403 });
            await expect(updateChurchLogin(context, former.id, { churchAdministrator: true })).rejects.toMatchObject({
                status: 409,
                code: "PERSON_INACTIVE",
            });
        });

        it("refuses even a change of nothing to a linked login without the role, and writes nothing for anyone", async () => {
            const { church, context } = await runChurch();
            const member = await regularLogin();
            await linkLogin(member.login, church);
            const before = await getChurchLogin(context, member.login.id);

            await expect(updateChurchLogin(await contextOf(member.actor, church), member.login.id, {})).rejects.toMatchObject({
                status: 403,
            });
            await expect(updateChurchLogin(context, member.login.id, {})).resolves.toEqual(before);
        });

        it("reports a login without a Link in the Church as not found", async () => {
            const { context } = await runChurch();
            const stranger = await createLogin();

            await expect(updateChurchLogin(context, stranger.id, { churchAdministrator: true })).rejects.toMatchObject({
                status: 404,
                code: "CHURCH_LOGIN_NOT_FOUND",
            });
            await expect(getChurchLogin(context, stranger.id)).rejects.toMatchObject({ status: 404 });
        });

        it("keeps a Link's version when its login merely opens the Church", async () => {
            const { church, context } = await runChurch();
            const bruno = await regularLogin();
            await linkLogin(bruno.login, church);
            const before = await getChurchLogin(context, bruno.login.id);

            await openChurch(await contextOf(bruno.actor, church));

            await expect(
                updateChurchLogin(context, bruno.login.id, { churchAdministrator: true }, before.updatedAt),
            ).resolves.toMatchObject({
                churchAdministrator: true,
            });
        });

        it("fails on a stale version", async () => {
            const { church, context } = await runChurch();
            const bruno = await createLogin();
            await linkLogin(bruno, church);
            const current = await getChurchLogin(context, bruno.id);

            await expect(
                updateChurchLogin(context, bruno.id, { churchAdministrator: true }, new Date(current.updatedAt.getTime() - 1000)),
            ).rejects.toMatchObject({ status: 412 });
            await expect(updateChurchLogin(context, bruno.id, { churchAdministrator: true }, current.updatedAt)).resolves.toMatchObject({
                churchAdministrator: true,
            });
        });
    });

    describe("deactivating and reactivating a Link", () => {
        it("drops the role, cuts access to that Church only, and reactivating restores no role", async () => {
            const { church, context } = await runChurch();
            const bruno = await regularLogin();
            await linkLogin(bruno.login, church, { churchAdministrator: true });
            const other = await createChurchRow();
            await linkLogin(bruno.login, other);

            await expect(updateChurchLogin(context, bruno.login.id, { active: false })).resolves.toMatchObject({
                active: false,
                churchAdministrator: false,
            });
            await expect(contextOf(bruno.actor, church)).rejects.toMatchObject({ status: 404 });
            await expect(contextOf(bruno.actor, other)).resolves.toMatchObject({ church: { id: other.id } });

            await expect(updateChurchLogin(context, bruno.login.id, { active: true })).resolves.toMatchObject({
                active: true,
                churchAdministrator: false,
            });
        });

        it("is the Church administrators' alone, not a read-only Instance administrator's", async () => {
            const { church } = await runChurch();
            const bruno = await createLogin();
            await linkLogin(bruno, church);
            const instance = await contextOf((await instanceAdministrator()).actor, church);

            await expect(updateChurchLogin(instance, bruno.id, { active: false })).rejects.toMatchObject({ status: 403 });
        });
    });

    describe("an Instance administrator naming themselves", () => {
        it("ties them to the Church as its administrator and records it in the Church's log as its own act", async () => {
            const { church } = await runChurch();
            const { login, actor } = await instanceAdministrator();

            await expect(updateChurchLogin(await contextOf(actor, church), login.id, { churchAdministrator: true })).resolves.toMatchObject(
                {
                    churchAdministrator: true,
                    active: true,
                },
            );
            const context = await contextOf(actor, church);
            expect(can(context, "church:administer")).toBe(true);
            const entries = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "church." }));
            expect(entries.data.map((entry) => entry.action)).toEqual(["church.administrator-self-name"]);
        });

        it("is the Instance administrator's alone: no one else can tie themselves to a Church", async () => {
            const { church } = await runChurch();
            const { login, actor } = await regularLogin();

            await expect(
                updateChurchLogin(await contextOf((await instanceAdministrator()).actor, church), login.id, { churchAdministrator: true }),
            ).rejects.toMatchObject({
                status: 404,
            });
            await expect(contextOf(actor, church)).rejects.toMatchObject({ status: 404 });
        });
    });

    it("records each change in the Church's audit log", async () => {
        const { church, context } = await runChurch();
        const bruno = await createLogin();
        await linkLogin(bruno, church);

        await inviteToChurch(context, { email: "novo@example.com" });
        await updateChurchLogin(context, bruno.id, { churchAdministrator: true });
        await updateChurchLogin(context, bruno.id, { active: false });
        await updateChurchLogin(context, bruno.id, { active: true });

        const entries = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ sort: "createdAt:asc" }));
        expect(entries.data.map((entry) => entry.action)).toEqual([
            "church.user-invite",
            "church.administrator-add",
            // The Person's state, whichever screen changed it
            "person.deactivate",
            "person.reactivate",
        ]);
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
            expect((await listMyChurches(someone.actor, myChurchesQuery.parse({}))).data).toEqual([]);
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

        await expect(updateChurchLogin(context, member.login.id, { churchAdministrator: true })).resolves.toMatchObject({
            churchAdministrator: true,
        });
        await expect(updateChurchLogin(context, login.id, { churchAdministrator: true })).resolves.toMatchObject({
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
        expect((await listMyChurches(admin.actor, myChurchesQuery.parse({}))).pagination.total).toBe(0);
        expect((await listMyChurches(member.actor, myChurchesQuery.parse({}))).data.map((c) => c.id)).toEqual([other.id]);
        await expect(landingChurch(admin.actor)).resolves.toBeNull();
        await expect(landingChurch(member.actor)).resolves.toMatchObject({ id: other.id });
        const deleted = await listAuditLogs(actor, listAuditLogsQuery.parse({ entityId: church.id }));
        expect(deleted.data).toEqual([
            expect.objectContaining({ action: "church.delete", metadata: expect.objectContaining({ name: "Vila Nova" }) }),
        ]);

        // ADR 0004: nothing is erased — the Church, its Links and its audit log remain in the database. Read straight from
        // it: no service can reach a deleted row any more
        await expect(db.church.findUnique({ where: { id: church.id }, select: { deletedAt: true } })).resolves.toEqual({
            deletedAt: expect.any(Date),
        });
        await expect(db.link.count({ where: { churchId: church.id } })).resolves.toBe(2);
        await expect(db.auditLog.count({ where: { churchId: church.id } })).resolves.toBeGreaterThan(0);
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
