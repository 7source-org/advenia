import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs, listChurchAuditLogs } from "@/features/audit/service";
import { listUsersQuery } from "@/features/users/schemas";
import { listUsers } from "@/features/users/service";
import { can } from "@/lib/auth/permissions";
import {
    actorFor,
    createChurchRow,
    deactivateChurchRow,
    deactivateLink,
    createLogin,
    instanceAdministrator,
    linkLogin,
    queuedJobs,
    regularLogin,
} from "@/test/db/factories";
import { type CreateChurchInput, listChurchesQuery, myChurchesQuery } from "./schemas";
import {
    createChurch,
    getChurch,
    landingChurch,
    listChurches,
    listMyChurches,
    openChurch,
    resolveChurchContext,
    updateChurch,
} from "./service";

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
        expect(context.link).toEqual({ churchAdministrator: true });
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
        expect(context.link).toEqual({ churchAdministrator: true });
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
        expect(bySlug.link).toEqual({ churchAdministrator: false });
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
