import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { exportAccountData } from "@/features/account/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { updatePerson } from "@/features/persons/service";
import { archivePosition, createPosition } from "@/features/positions/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { createChurchRow, deactivateLink, instanceAdministrator, linkLogin, personWithoutLogin, regularLogin } from "@test/db/factories";
import {
    type AddFromMinistryCatalogFormValues,
    type CreateMinistryFormValues,
    MINISTRY_COLORS,
    type UpdateMinistryFormValues,
    addFromMinistryCatalogSchema,
    createMinistrySchema,
    listLeaderCandidatesQuery,
    listMinistriesQuery,
    listMinistryLeadersQuery,
    listMinistryPeopleQuery,
    listPeopleCandidatesQuery,
    updateMinistryPersonPositionsSchema,
    updateMinistrySchema,
} from "./schemas";
import {
    addFromMinistryCatalog,
    addMinistryPerson,
    createMinistry,
    deleteMinistry,
    getMinistry,
    getMinistryCatalog,
    listLeaderCandidates,
    listMinistries,
    listMinistryLeaders,
    listMinistryPeople,
    listPeopleCandidates,
    nameMinistryLeader,
    removeMinistryLeader,
    removeMinistryPerson,
    resolveMinistryContext,
    suggestedMinistryColor,
    updateMinistry,
    updateMinistryPersonPositions,
} from "./service";

// The service receives validated input: parse it as the action and the route do (messages don't matter here)
const noTranslation = ((key: string) => key) as never;
const input = (values: CreateMinistryFormValues) => createMinistrySchema(noTranslation).parse(values);
const changes = (values: UpdateMinistryFormValues) => updateMinistrySchema(noTranslation).parse(values);
const catalogKeys = (values: AddFromMinistryCatalogFormValues) => addFromMinistryCatalogSchema(noTranslation).parse(values);

/** A Church with one Church administrator, and the administrator's Church context. */
async function administeredChurch(name = "Central") {
    const church = await createChurchRow({ name });
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

const names = async (context: Parameters<typeof listMinistries>[0], query = {}) =>
    (await listMinistries(context, listMinistriesQuery.parse(query))).data.map((ministry) => ministry.name);

describe("Ministries of a Church", () => {
    it("are created by a Church administrator and listed in alphabetical order", async () => {
        const { context } = await administeredChurch();

        const music = await createMinistry(context, input({ name: "  Music ", description: "Sabbath worship" }));
        await createMinistry(context, input({ name: "Audio/Visual" }));
        await createMinistry(context, input({ name: "welcome" }));

        expect(music).toMatchObject({ name: "Music", description: "Sabbath worship" });
        expect(await names(context)).toEqual(["Audio/Visual", "Music", "welcome"]);
    });

    it("have a name unique in their Church, ignoring case and surrounding spaces", async () => {
        const central = await administeredChurch("Central");
        const vilaNova = await administeredChurch("Vila Nova");
        await createMinistry(central.context, input({ name: "Música" }));

        await expect(createMinistry(central.context, input({ name: "  MÚSICA  " }))).rejects.toMatchObject({
            status: 409,
            code: "MINISTRY_NAME_TAKEN",
        });
        // Another Church may use it
        await expect(createMinistry(vilaNova.context, input({ name: "Música" }))).resolves.toMatchObject({ name: "Música" });
        expect(await names(central.context)).toEqual(["Música"]);
    });

    it("are searched by name, ignoring case", async () => {
        const { context } = await administeredChurch();
        for (const name of ["Sabbath School", "Music", "Children's Sabbath School"]) await createMinistry(context, input({ name }));

        expect(await names(context, { search: "sabbath" })).toEqual(["Children's Sabbath School", "Sabbath School"]);
        expect((await listMinistries(context, listMinistriesQuery.parse({ search: "sabbath" }))).pagination.total).toBe(2);
    });

    it("start with the generic icon and the first colour no other Ministry of the Church uses", async () => {
        const { context } = await administeredChurch();
        const other = await administeredChurch("Vila Nova");
        await createMinistry(other.context, input({ name: "Music" }));
        await createMinistry(context, input({ name: "Sound", color: "orange" }));

        // red is free in this Church (another Church's use doesn't count), then orange is taken: amber
        expect(await suggestedMinistryColor(context)).toBe("red");
        expect(await createMinistry(context, input({ name: "Music" }))).toMatchObject({ icon: "users", color: "red" });
        expect(await createMinistry(context, input({ name: "Welcome", icon: "door-open" }))).toMatchObject({
            icon: "door-open",
            color: "amber",
        });
    });

    it("start with the first colour again when every colour is used, and may repeat one on purpose", async () => {
        const { context } = await administeredChurch();
        for (const [index, color] of MINISTRY_COLORS.entries()) await createMinistry(context, input({ name: `Ministry ${index}`, color }));

        expect(await createMinistry(context, input({ name: "Sixteenth" }))).toMatchObject({ color: "red" });
        expect(await createMinistry(context, input({ name: "Another rose", color: "rose" }))).toMatchObject({ color: "rose" });
    });

    it("are opened one by one only in their own Church", async () => {
        const central = await administeredChurch("Central");
        const vilaNova = await administeredChurch("Vila Nova");
        const music = await createMinistry(central.context, input({ name: "Music", icon: "music", color: "violet" }));

        expect(await getMinistry(central.context, music.id)).toEqual(music);
        await expect(getMinistry(vilaNova.context, music.id)).rejects.toMatchObject({ status: 404, code: "MINISTRY_NOT_FOUND" });
        await expect(getMinistry(central.context, "unknown")).rejects.toMatchObject({ status: 404, code: "MINISTRY_NOT_FOUND" });
    });

    it("are seen by every Link of the Church, and created only by its Church administrators", async () => {
        const { church, context } = await administeredChurch();
        const music = await createMinistry(context, input({ name: "Music" }));
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });

        expect(await names(memberContext)).toEqual(["Music"]);
        expect(await getMinistry(memberContext, music.id)).toEqual(music);
        await expect(createMinistry(memberContext, input({ name: "Sound" }))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    });

    it("are read-only for the Instance administrator until they are named the Church's administrator", async () => {
        const { church, context } = await administeredChurch();
        await createMinistry(context, input({ name: "Music" }));
        const instance = await instanceAdministrator();
        const readOnly = await resolveChurchContext(instance.actor, { id: church.id });

        expect(await names(readOnly)).toEqual(["Music"]);
        await expect(createMinistry(readOnly, input({ name: "Sound" }))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

        await linkLogin(instance.login, church, { churchAdministrator: true });
        const named = await resolveChurchContext(instance.actor, { id: church.id });
        await expect(createMinistry(named, input({ name: "Sound" }))).resolves.toMatchObject({ name: "Sound" });
    });

    it("are out of reach of a login not linked to the Church: the Church itself is not found", async () => {
        const { church } = await administeredChurch();
        const stranger = await regularLogin();

        await expect(resolveChurchContext(stranger.actor, { id: church.id })).rejects.toMatchObject({
            status: 404,
            code: "CHURCH_NOT_FOUND",
        });
    });

    it("record their creation in the Church's audit log and send `ministry.created` to its endpoints", async () => {
        const { context } = await administeredChurch();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.created"],
        });

        const music = await createMinistry(context, input({ name: "Music", icon: "music", color: "violet" }));

        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: music.id }));
        expect(entries.map((entry) => entry.action)).toEqual(["ministry.create"]);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(deliveries.map(({ eventType, payload }) => ({ eventType, payload }))).toEqual([
            {
                eventType: "ministry.created",
                payload: expect.objectContaining({
                    churchId: context.church.id,
                    data: {
                        id: music.id,
                        name: "Music",
                        description: null,
                        icon: "music",
                        color: "violet",
                        note: null,
                        createdAt: music.createdAt.toISOString(),
                        updatedAt: music.updatedAt.toISOString(),
                    },
                }),
            },
        ]);
    });
});

describe("Editing a Ministry", () => {
    it("renames it and changes its description, icon and colour, keeping what wasn't sent", async () => {
        const { context } = await administeredChurch();
        const music = await createMinistry(context, input({ name: "Music", description: "Sabbath worship", color: "violet" }));

        const renamed = await updateMinistry(context, music.id, changes({ name: "  Praise ", icon: "guitar" }));

        expect(renamed).toMatchObject({ id: music.id, name: "Praise", description: "Sabbath worship", icon: "guitar", color: "violet" });
        expect(await getMinistry(context, music.id)).toEqual(renamed);
        expect(await updateMinistry(context, music.id, changes({ description: " ", color: "rose" }))).toMatchObject({
            name: "Praise",
            description: null,
            color: "rose",
        });
    });

    it("keeps the name unique in the Church, ignoring case and surrounding spaces, though it may change its own case", async () => {
        const { context } = await administeredChurch();
        await createMinistry(context, input({ name: "Music" }));
        const sound = await createMinistry(context, input({ name: "Sound" }));

        await expect(updateMinistry(context, sound.id, changes({ name: " MUSIC " }))).rejects.toMatchObject({
            status: 409,
            code: "MINISTRY_NAME_TAKEN",
        });
        expect(await updateMinistry(context, sound.id, changes({ name: "SOUND" }))).toMatchObject({ name: "SOUND" });
    });

    it("fails with 412 when someone else changed it meanwhile, and succeeds with the version just read", async () => {
        const { context } = await administeredChurch();
        const music = await createMinistry(context, input({ name: "Music" }));
        const praise = await updateMinistry(context, music.id, changes({ name: "Praise" }), music.updatedAt);

        await expect(updateMinistry(context, music.id, changes({ color: "rose" }), music.updatedAt)).rejects.toMatchObject({
            status: 412,
            code: "STALE_RESOURCE",
        });
        // Even sending back what it already has, a stale version is refused
        await expect(updateMinistry(context, music.id, changes({ name: "Praise" }), music.updatedAt)).rejects.toMatchObject({
            status: 412,
        });
        expect(await updateMinistry(context, music.id, changes({ color: "rose" }), praise.updatedAt)).toMatchObject({
            name: "Praise",
            color: "rose",
        });
    });
});

describe("Deleting a Ministry", () => {
    it("makes it not found for everyone, the Instance administrator included, and frees its name", async () => {
        const { church, context } = await administeredChurch();
        const music = await createMinistry(context, input({ name: "Music" }));
        const sound = await createMinistry(context, input({ name: "Sound" }));
        const instance = await resolveChurchContext((await instanceAdministrator()).actor, { id: church.id });

        await deleteMinistry(context, music.id);

        expect(await names(context)).toEqual(["Sound"]);
        expect(await names(instance)).toEqual(["Sound"]);
        for (const reader of [context, instance]) {
            await expect(getMinistry(reader, music.id)).rejects.toMatchObject({ status: 404, code: "MINISTRY_NOT_FOUND" });
        }
        await expect(updateMinistry(context, music.id, changes({ color: "rose" }))).rejects.toMatchObject({ status: 404 });
        await expect(deleteMinistry(context, music.id)).rejects.toMatchObject({ status: 404, code: "MINISTRY_NOT_FOUND" });
        // Its name is free again, for a new Ministry or a rename
        const again = await createMinistry(context, input({ name: "music" }));
        expect(again.id).not.toBe(music.id);
        await deleteMinistry(context, again.id);
        expect(await updateMinistry(context, sound.id, changes({ name: "Music" }))).toMatchObject({ name: "Music" });
    });
});

describe("Editing and deleting Ministries", () => {
    it("are only for the Church's administrators: a plain Link and the read-only Instance administrator get 403", async () => {
        const { church, context } = await administeredChurch();
        const music = await createMinistry(context, input({ name: "Music" }));
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const instance = await instanceAdministrator();

        for (const actor of [member.actor, instance.actor]) {
            const outsider = await resolveChurchContext(actor, { id: church.id });
            await expect(updateMinistry(outsider, music.id, changes({ name: "Praise" }))).rejects.toMatchObject({
                status: 403,
                code: "FORBIDDEN",
            });
            await expect(deleteMinistry(outsider, music.id)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        }
        expect(await getMinistry(context, music.id)).toEqual(music);

        // Once named the Church's administrator, the Instance administrator may
        await linkLogin(instance.login, church, { churchAdministrator: true });
        const named = await resolveChurchContext(instance.actor, { id: church.id });
        expect(await updateMinistry(named, music.id, changes({ name: "Praise" }))).toMatchObject({ name: "Praise" });
        await expect(deleteMinistry(named, music.id)).resolves.toBeUndefined();
    });

    it("can't reach another Church's Ministry", async () => {
        const central = await administeredChurch("Central");
        const vilaNova = await administeredChurch("Vila Nova");
        const music = await createMinistry(central.context, input({ name: "Music" }));

        await expect(updateMinistry(vilaNova.context, music.id, changes({ name: "Praise" }))).rejects.toMatchObject({ status: 404 });
        await expect(deleteMinistry(vilaNova.context, music.id)).rejects.toMatchObject({ status: 404 });
        expect(await getMinistry(central.context, music.id)).toEqual(music);
    });

    it("record the changed fields and the deletion in the Church's audit log and send `ministry.updated` and `ministry.deleted`", async () => {
        const { context } = await administeredChurch();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.updated", "ministry.deleted"],
        });
        const music = await createMinistry(context, input({ name: "Music", color: "violet" }));

        // The colour sent is the one it has: only the name changed
        const praise = await updateMinistry(context, music.id, changes({ name: "Praise", color: "violet" }));
        // Nothing changes: nothing recorded nor sent
        await updateMinistry(context, music.id, changes({ name: "Praise" }));
        await deleteMinistry(context, music.id);

        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: music.id }));
        expect(entries.map(({ action, metadata }) => ({ action, metadata }))).toEqual([
            { action: "ministry.delete", metadata: { name: "Praise" } },
            { action: "ministry.update", metadata: { name: "Praise" } },
            { action: "ministry.create", metadata: expect.anything() },
        ]);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        const data = { ...praise, createdAt: praise.createdAt.toISOString(), updatedAt: praise.updatedAt.toISOString() };
        expect(deliveries.map(({ eventType, payload }) => ({ eventType, data: (payload as { data: unknown }).data })).toReversed()).toEqual(
            [
                { eventType: "ministry.updated", data },
                { eventType: "ministry.deleted", data },
            ],
        );
    });
});

const catalog = async (context: Parameters<typeof getMinistryCatalog>[0]) =>
    (await getMinistryCatalog(context)).map(({ name, available }) => ({ name, available }));

describe("Catalogue of default Ministries", () => {
    it("lists the eight defaults in the Church's default language, with their icon and colour, all available in a new Church", async () => {
        const { context } = await administeredChurch();

        expect(await getMinistryCatalog(context)).toEqual([
            { key: "sound", name: "Sonoplastia", icon: "audio-lines", color: "slate", available: true },
            { key: "music", name: "Louvor", icon: "music", color: "violet", available: true },
            { key: "welcome", name: "Recepção", icon: "door-open", color: "amber", available: true },
            { key: "preaching", name: "Pregação", icon: "book-open", color: "blue", available: true },
            { key: "cleaning", name: "Limpeza", icon: "sparkles", color: "teal", available: true },
            { key: "sabbath-school", name: "Escola Sabatina", icon: "graduation-cap", color: "green", available: true },
            { key: "deacons", name: "Diáconos", icon: "hand-helping", color: "orange", available: true },
            { key: "deaconesses", name: "Diaconisas", icon: "heart-handshake", color: "rose", available: true },
        ]);
    });

    it("adds the chosen entries as ordinary Ministries, audited and sent as `ministry.created`", async () => {
        const { admin, context } = await administeredChurch();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.created"],
        });

        const added = await addFromMinistryCatalog(context, catalogKeys({ keys: ["music", "sound", "music"] }));

        // Each key once, in catalogue order; no description, nothing marking where it came from
        expect(added).toEqual([
            {
                id: expect.any(String),
                name: "Sonoplastia",
                description: null,
                icon: "audio-lines",
                color: "slate",
                note: null,
                createdAt: expect.any(Date),
                updatedAt: expect.any(Date),
            },
            {
                id: expect.any(String),
                name: "Louvor",
                description: null,
                icon: "music",
                color: "violet",
                note: null,
                createdAt: expect.any(Date),
                updatedAt: expect.any(Date),
            },
        ]);
        expect(await names(context)).toEqual(["Louvor", "Sonoplastia"]);
        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "ministry." }));
        expect(
            entries
                .map(({ action, entityId, user }) => ({ action, entityId, userId: user?.id }))
                .toSorted((a, b) => a.entityId!.localeCompare(b.entityId!)),
        ).toEqual(
            added
                .map(({ id }) => ({ action: "ministry.create", entityId: id, userId: admin.login.id }))
                .toSorted((a, b) => a.entityId.localeCompare(b.entityId)),
        );
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(
            deliveries
                .map(({ eventType, payload }) => ({ eventType, name: (payload as { data: { name: string } }).data.name }))
                .toReversed(),
        ).toEqual([
            { eventType: "ministry.created", name: "Sonoplastia" },
            { eventType: "ministry.created", name: "Louvor" },
        ]);
        expect(await catalog(context)).toEqual(
            expect.arrayContaining([
                { name: "Louvor", available: false },
                { name: "Sonoplastia", available: false },
                { name: "Recepção", available: true },
            ]),
        );
    });

    it("refuses an entry the Church already has and adds nothing then", async () => {
        const { context } = await administeredChurch();
        await createMinistry(context, input({ name: "  louvor " }));

        await expect(addFromMinistryCatalog(context, catalogKeys({ keys: ["sound", "music"] }))).rejects.toMatchObject({
            status: 409,
            code: "MINISTRY_CATALOG_ENTRY_UNAVAILABLE",
        });
        expect(await names(context)).toEqual(["louvor"]);
    });

    it("makes an entry available again once its Ministry is renamed or deleted", async () => {
        const { context } = await administeredChurch();
        const [sound, music] = await addFromMinistryCatalog(context, catalogKeys({ keys: ["sound", "music"] }));

        // Renamed "Louvor" to "Música": "Louvor" may come back
        await updateMinistry(context, music!.id, changes({ name: "Música" }));
        await deleteMinistry(context, sound!.id);

        expect((await catalog(context)).slice(0, 2)).toEqual([
            { name: "Sonoplastia", available: true },
            { name: "Louvor", available: true },
        ]);
        await addFromMinistryCatalog(context, catalogKeys({ keys: ["sound", "music"] }));
        expect(await names(context)).toEqual(["Louvor", "Música", "Sonoplastia"]);
    });

    it("names entries in the Church's current default language, keeping those added before", async () => {
        const { church, context } = await administeredChurch();
        await addFromMinistryCatalog(context, catalogKeys({ keys: ["welcome"] }));
        await updateChurch(context.actor, church.id, { defaultLanguage: "es-419" });
        const spanish = await resolveChurchContext(context.actor, { id: church.id });

        // "Recepción" is not "Recepção": available in Spanish, and the Portuguese Ministry keeps its name
        expect((await catalog(spanish)).slice(0, 3)).toEqual([
            { name: "Sonido", available: true },
            { name: "Música", available: true },
            { name: "Recepción", available: true },
        ]);
        await addFromMinistryCatalog(spanish, catalogKeys({ keys: ["welcome"] }));
        // Both kept; their order follows the database's collation (glibc and musl sort "ã" and "i" differently).
        expect((await names(spanish)).toSorted()).toEqual(["Recepción", "Recepção"].toSorted());
        await updateChurch(context.actor, church.id, { defaultLanguage: "en" });
        const english = await resolveChurchContext(context.actor, { id: church.id });
        expect((await catalog(english)).map(({ name }) => name)).toEqual([
            "Audio/Visual",
            "Music",
            "Greeters",
            "Preaching",
            "Cleaning",
            "Sabbath School",
            "Deacons",
            "Deaconesses",
        ]);
    });

    it("is read by everyone linked to the Church and added to only by its administrators", async () => {
        const { church, context } = await administeredChurch();
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        const instance = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instance.actor, { id: church.id });

        expect(await getMinistryCatalog(memberContext)).toHaveLength(8);
        expect(await getMinistryCatalog(instanceContext)).toHaveLength(8);
        for (const reader of [memberContext, instanceContext]) {
            await expect(addFromMinistryCatalog(reader, catalogKeys({ keys: ["music"] }))).rejects.toMatchObject({ status: 403 });
        }
        expect(await names(context)).toEqual([]);
    });
});

// ── Ministry leaders ─────────────────────────────────────────────────────────

type Context = Parameters<typeof listMinistries>[0];

/** A login with an active Link in the Church (no role), and their Church context. */
async function linkedLogin(church: { id: string }, name?: string) {
    const person = await regularLogin(name ? { name } : {});
    const link = await linkLogin(person.login, church);
    return { ...person, link, context: await resolveChurchContext(person.actor, { id: church.id }) };
}

const leaderNames = async (context: Context, ministryId: string) =>
    (await listMinistryLeaders(context, ministryId, listMinistryLeadersQuery.parse({}))).data.map(({ name }) => name);

const candidateNames = async (context: Context, ministryId: string, query = {}) =>
    (await listLeaderCandidates(context, ministryId, listLeaderCandidatesQuery.parse(query))).data.map(({ name }) => name);

/** The Church's Ministries as the context sees them: name, leaders, whether it leads and may manage leaders. */
const standings = async (context: Context) =>
    (await listMinistries(context, listMinistriesQuery.parse({}))).data.map(({ name, leaders, leading, canManageLeaders }) => ({
        name,
        leaders: leaders.map((leader) => leader.name),
        leading,
        canManageLeaders,
    }));

/** A Church with an administrator, Sound and Music, and two plain Links (Ana and Bruno). */
async function churchWithMinistries() {
    const base = await administeredChurch();
    const sound = await createMinistry(base.context, input({ name: "Sound" }));
    const music = await createMinistry(base.context, input({ name: "Music" }));
    const ana = await linkedLogin(base.church, "Ana Souza");
    const bruno = await linkedLogin(base.church, "Bruno Lima");
    return { ...base, sound, music, ana, bruno };
}

/** Re-reads a login's Church context (its standing changed). */
const contextOf = (person: { actor: Context["actor"] }, church: { id: string }) => resolveChurchContext(person.actor, { id: church.id });

describe("Ministry leaders", () => {
    it("are named by a Church administrator, several per Ministry, and seen by everyone by name and photo", async () => {
        const { church, context, admin, sound, music, ana, bruno } = await churchWithMinistries();

        const named = await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        await nameMinistryLeader(context, sound.id, { personId: bruno.login.personId });
        // A Church administrator may name themselves
        await nameMinistryLeader(context, music.id, { personId: admin.login.personId });

        expect(named).toEqual({ leader: { personId: ana.login.personId, name: "Ana Souza", photo: null }, added: true });
        expect(await leaderNames(context, sound.id)).toEqual(["Ana Souza", "Bruno Lima"]);
        const member = await linkedLogin(church);
        expect(await leaderNames(member.context, sound.id)).toEqual(["Ana Souza", "Bruno Lima"]);
        expect(await standings(member.context)).toEqual([
            { name: "Music", leaders: [admin.login.name], leading: false, canManageLeaders: false },
            { name: "Sound", leaders: ["Ana Souza", "Bruno Lima"], leading: false, canManageLeaders: false },
        ]);
        // No contact detail travels with a leader
        const { data } = await listMinistryLeaders(member.context, sound.id, listMinistryLeadersQuery.parse({}));
        expect(data.map((leader) => Object.keys(leader).toSorted())).toEqual([
            ["name", "personId", "photo"],
            ["name", "personId", "photo"],
        ]);
    });

    it("show a leader which Ministries they lead, and let them manage only those", async () => {
        const { church, context, sound, ana } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        const leader = await contextOf(ana, church);

        expect(await standings(leader)).toEqual([
            { name: "Music", leaders: [], leading: false, canManageLeaders: false },
            { name: "Sound", leaders: ["Ana Souza"], leading: true, canManageLeaders: true },
        ]);
        expect(await resolveMinistryContext(leader, sound.id)).toMatchObject({ ministry: { id: sound.id }, leading: true });
        // A Church administrator holds every leader power without being marked as leader
        expect(await standings(context)).toEqual([
            { name: "Music", leaders: [], leading: false, canManageLeaders: true },
            { name: "Sound", leaders: ["Ana Souza"], leading: false, canManageLeaders: true },
        ]);
    });

    it("can be named by a co-leader, while leading another Ministry or just being linked gives nothing", async () => {
        const { church, context, sound, music, ana, bruno } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        const leader = await contextOf(ana, church);
        const carla = await linkedLogin(church, "Carla Dias");

        await expect(nameMinistryLeader(leader, sound.id, { personId: bruno.login.personId })).resolves.toMatchObject({
            leader: { name: "Bruno Lima" },
        });
        await expect(nameMinistryLeader(leader, music.id, { personId: bruno.login.personId })).rejects.toMatchObject({
            status: 403,
            code: "FORBIDDEN",
        });
        await expect(nameMinistryLeader(carla.context, sound.id, { personId: carla.login.personId })).rejects.toMatchObject({
            status: 403,
        });
        await expect(removeMinistryLeader(carla.context, sound.id, ana.login.personId)).rejects.toMatchObject({ status: 403 });
        await expect(listLeaderCandidates(carla.context, sound.id, listLeaderCandidatesQuery.parse({}))).rejects.toMatchObject({
            status: 403,
        });
        expect(await leaderNames(context, sound.id)).toEqual(["Ana Souza", "Bruno Lima"]);
        expect(await leaderNames(context, music.id)).toEqual([]);
    });

    it("are read-only for the Instance administrator until they are named the Church's administrator", async () => {
        const { church, context, sound, ana } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        const instance = await instanceAdministrator();
        const readOnly = await contextOf(instance, church);

        expect(await leaderNames(readOnly, sound.id)).toEqual(["Ana Souza"]);
        expect((await standings(readOnly)).map(({ canManageLeaders }) => canManageLeaders)).toEqual([false, false]);
        await expect(removeMinistryLeader(readOnly, sound.id, ana.login.personId)).rejects.toMatchObject({ status: 403 });
        await expect(listLeaderCandidates(readOnly, sound.id, listLeaderCandidatesQuery.parse({}))).rejects.toMatchObject({
            status: 403,
        });

        await updatePerson(readOnly, instance.login.personId, { churchAdministrator: true });
        const named = await contextOf(instance, church);
        await removeMinistryLeader(named, sound.id, ana.login.personId);
        expect(await leaderNames(named, sound.id)).toEqual([]);
    });

    it("are out of reach of another Church and of a deleted Ministry", async () => {
        const { context, sound, ana } = await churchWithMinistries();
        const other = await administeredChurch("Vila Nova");

        await expect(nameMinistryLeader(other.context, sound.id, { personId: ana.login.personId })).rejects.toMatchObject({
            status: 404,
            code: "MINISTRY_NOT_FOUND",
        });
        await expect(listMinistryLeaders(other.context, sound.id, listMinistryLeadersQuery.parse({}))).rejects.toMatchObject({
            status: 404,
            code: "MINISTRY_NOT_FOUND",
        });
        await deleteMinistry(context, sound.id);
        await expect(resolveMinistryContext(context, sound.id)).rejects.toMatchObject({ status: 404, code: "MINISTRY_NOT_FOUND" });
    });

    it("are named once: naming someone already leading changes nothing", async () => {
        const { context, sound, ana } = await churchWithMinistries();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.leader_added"],
        });

        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        await expect(nameMinistryLeader(context, sound.id, { personId: ana.login.personId })).resolves.toEqual({
            leader: expect.objectContaining({ personId: ana.login.personId }),
            added: false,
        });

        expect(await leaderNames(context, sound.id)).toEqual(["Ana Souza"]);
        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: sound.id }));
        expect(entries.filter(({ action }) => action === "ministry.leader-add")).toHaveLength(1);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(deliveries).toHaveLength(1);
    });

    it("are chosen among the Church's active Links: anyone else is not found", async () => {
        const { church, context, sound, ana } = await churchWithMinistries();
        const stranger = await regularLogin();
        const other = await administeredChurch("Vila Nova");
        const elsewhere = await linkedLogin(other.church);
        await deactivateLink(ana.link);
        const instance = await instanceAdministrator();
        await contextOf(instance, church);

        for (const personId of [
            stranger.login.personId,
            elsewhere.login.personId,
            ana.login.personId,
            instance.login.personId,
            "unknown",
        ]) {
            await expect(nameMinistryLeader(context, sound.id, { personId })).rejects.toMatchObject({
                status: 404,
                code: "LEADER_CANDIDATE_NOT_FOUND",
            });
        }
        expect(await leaderNames(context, sound.id)).toEqual([]);
    });

    it("are found by name among the active Links not leading yet, with no e-mail", async () => {
        const { church, context, admin, sound, ana, bruno } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: bruno.login.personId });
        const inactive = await linkedLogin(church, "Ana Inactive");
        await deactivateLink(inactive.link);
        await linkedLogin((await administeredChurch("Vila Nova")).church, "Ana Elsewhere");

        // Church administrators are candidates too; Bruno already leads
        expect(await candidateNames(context, sound.id)).toEqual([admin.login.name, "Ana Souza"].toSorted());
        expect(await candidateNames(context, sound.id, { search: "ana" })).toEqual(["Ana Souza"]);
        // The e-mail is neither shown nor searched
        expect(await candidateNames(context, sound.id, { search: ana.login.email.split("@")[0] })).toEqual([]);
        const { data } = await listLeaderCandidates(context, sound.id, listLeaderCandidatesQuery.parse({ search: "ana" }));
        expect(data).toEqual([{ personId: ana.login.personId, name: "Ana Souza", photo: null }]);
        // A leader searches too
        expect(await candidateNames(await contextOf(bruno, church), sound.id, { search: "ana" })).toEqual(["Ana Souza"]);
    });

    it("are removed by a Church administrator or a co-leader, and a leader may step down leaving none", async () => {
        const { church, context, sound, ana, bruno } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        await nameMinistryLeader(context, sound.id, { personId: bruno.login.personId });

        // Bruno removes his co-leader, then steps down himself
        const leader = await contextOf(bruno, church);
        await removeMinistryLeader(leader, sound.id, ana.login.personId);
        await removeMinistryLeader(leader, sound.id, bruno.login.personId);

        expect(await leaderNames(context, sound.id)).toEqual([]);
        expect(await standings(await contextOf(bruno, church))).toContainEqual({
            name: "Sound",
            leaders: [],
            leading: false,
            canManageLeaders: false,
        });
        await expect(removeMinistryLeader(context, sound.id, bruno.login.personId)).rejects.toMatchObject({
            status: 404,
            code: "MINISTRY_LEADER_NOT_FOUND",
        });
        // Named again after stepping down: a new leadership
        await nameMinistryLeader(context, sound.id, { personId: bruno.login.personId });
        expect(await leaderNames(context, sound.id)).toEqual(["Bruno Lima"]);
    });

    it("record namings and removals (stepping down said so) and send `ministry.leader_added` and `ministry.leader_removed`", async () => {
        const { church, context, admin, sound, ana } = await churchWithMinistries();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.leader_added", "ministry.leader_removed"],
        });

        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        await nameMinistryLeader(context, sound.id, { personId: admin.login.personId });
        await removeMinistryLeader(context, sound.id, admin.login.personId);
        await removeMinistryLeader(await contextOf(ana, church), sound.id, ana.login.personId);

        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: sound.id }));
        expect(
            entries
                .map(({ action, user, metadata }) => ({ action, userId: user?.id, metadata }))
                .toReversed()
                .slice(1),
        ).toEqual([
            { action: "ministry.leader-add", userId: admin.login.id, metadata: { leaderId: ana.login.personId } },
            { action: "ministry.leader-add", userId: admin.login.id, metadata: { leaderId: admin.login.personId } },
            { action: "ministry.leader-remove", userId: admin.login.id, metadata: { leaderId: admin.login.personId, steppingDown: true } },
            { action: "ministry.leader-remove", userId: ana.login.id, metadata: { leaderId: ana.login.personId, steppingDown: true } },
        ]);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        const leaderOf = (login: { personId: string; name: string }) => ({
            ministryId: sound.id,
            leader: { personId: login.personId, name: login.name, photo: null },
        });
        expect(deliveries.map(({ eventType, payload }) => ({ eventType, data: (payload as { data: unknown }).data })).toReversed()).toEqual(
            [
                { eventType: "ministry.leader_added", data: leaderOf(ana.login) },
                { eventType: "ministry.leader_added", data: leaderOf(admin.login) },
                { eventType: "ministry.leader_removed", data: leaderOf(admin.login) },
                { eventType: "ministry.leader_removed", data: leaderOf(ana.login) },
            ],
        );
    });

    it("end when the leader's Link is deactivated, sent as `ministry.leader_removed`, and reactivating restores none", async () => {
        const { church, context, sound, music, ana, bruno } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        await nameMinistryLeader(context, music.id, { personId: ana.login.personId });
        await nameMinistryLeader(context, music.id, { personId: bruno.login.personId });
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.leader_removed"],
        });

        await updatePerson(context, ana.login.personId, { active: false });

        expect((await standings(context)).map(({ name, leaders }) => ({ name, leaders }))).toEqual([
            { name: "Music", leaders: ["Bruno Lima"] },
            { name: "Sound", leaders: [] },
        ]);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        const leader = { personId: ana.login.personId, name: "Ana Souza", photo: null };
        expect(deliveries.map(({ payload }) => (payload as { data: unknown }).data)).toEqual(
            expect.arrayContaining([
                { ministryId: sound.id, leader },
                { ministryId: music.id, leader },
            ]),
        );
        expect(deliveries).toHaveLength(2);
        // Each Ministry's log says whose leadership the deactivation ended
        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: sound.id }));
        expect(entries[0]).toMatchObject({
            action: "ministry.leader-remove",
            user: { id: context.actor.userId },
            metadata: { leaderId: ana.login.personId, linkDeactivated: true },
        });

        await updatePerson(context, ana.login.personId, { active: true });
        expect(await standings(await contextOf(ana, church))).toEqual([
            { name: "Music", leaders: ["Bruno Lima"], leading: false, canManageLeaders: false },
            { name: "Sound", leaders: [], leading: false, canManageLeaders: false },
        ]);
    });

    it("end when their Ministry is deleted", async () => {
        const { context, sound, ana } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });

        await deleteMinistry(context, sound.id);

        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: sound.id }));
        expect(entries[0]).toMatchObject({ action: "ministry.delete", metadata: { name: "Sound", leaderIds: [ana.login.personId] } });
        // A new Ministry with the same name starts with no leader, and the person leads nothing
        const again = await createMinistry(context, input({ name: "Sound" }));
        expect(await leaderNames(context, again.id)).toEqual([]);
        expect((await exportAccountData(ana.actor)).links).toMatchObject([{ ministries: [] }]);
    });

    it("appear in the leader's account export, per Link", async () => {
        const { context, church, sound, music, ana } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        await nameMinistryLeader(context, music.id, { personId: ana.login.personId });

        const { links } = await exportAccountData(ana.actor);

        expect(links).toMatchObject([
            {
                church: { id: church.id },
                ministries: [
                    { id: music.id, name: "Music", leader: true },
                    { id: sound.id, name: "Sound", leader: true },
                ],
            },
        ]);
    });
});

// ── Who serves in a Ministry ─────────────────────────────────────────────────

const peopleNames = async (context: Context, ministryId: string, query = {}) =>
    (await listMinistryPeople(context, ministryId, listMinistryPeopleQuery.parse(query))).data.map(({ name }) => name);

const peopleCandidateNames = async (context: Context, ministryId: string, query = {}) =>
    (await listPeopleCandidates(context, ministryId, listPeopleCandidatesQuery.parse(query))).data.map(({ name }) => name);

/** `churchWithMinistries` plus Persons without a login: Carla (phone only) and Davi (e-mail only). */
async function churchWithPeople() {
    const base = await churchWithMinistries();
    const carla = await personWithoutLogin(base.church, { name: "Carla Dias", phone: "+5511987654321" });
    const davi = await personWithoutLogin(base.church, { name: "Davi Rocha", email: "davi@example.com" });
    return { ...base, carla, davi };
}

describe("Who serves in a Ministry", () => {
    it("is added by a Church administrator, with or without a login, and listed by name and photo for everyone", async () => {
        const { church, context, sound, ana, carla, davi } = await churchWithPeople();

        const added = await addMinistryPerson(context, sound.id, { personId: davi.person.id });
        await addMinistryPerson(context, sound.id, { personId: carla.person.id });
        await addMinistryPerson(context, sound.id, { personId: ana.login.personId });

        expect(added).toEqual({ person: { personId: davi.person.id, name: "Davi Rocha", photo: null }, added: true });
        // Leaders and administrators see contacts, active state and hasNoActivePositions
        const { data } = await listMinistryPeople(context, sound.id, listMinistryPeopleQuery.parse({}));
        expect(data).toEqual([
            {
                personId: ana.login.personId,
                name: "Ana Souza",
                photo: null,
                minor: false,
                phone: null,
                email: ana.login.email,
                active: true,
                allPositions: true,
                positions: [],
                hasNoActivePositions: false,
                updatedAt: expect.any(Date),
            },
            {
                personId: carla.person.id,
                name: "Carla Dias",
                photo: null,
                minor: false,
                phone: "+5511987654321",
                email: null,
                active: true,
                allPositions: true,
                positions: [],
                hasNoActivePositions: false,
                updatedAt: expect.any(Date),
            },
            {
                personId: davi.person.id,
                name: "Davi Rocha",
                photo: null,
                minor: false,
                phone: null,
                email: "davi@example.com",
                active: true,
                allPositions: true,
                positions: [],
                hasNoActivePositions: false,
                updatedAt: expect.any(Date),
            },
        ]);
        // Anyone else linked to the Church: name, photo and Position tags (never hasNoActivePositions)
        const member = await linkedLogin(church, "Eva Member");
        const seen = await listMinistryPeople(member.context, sound.id, listMinistryPeopleQuery.parse({}));
        expect(seen.data).toEqual([
            { personId: ana.login.personId, name: "Ana Souza", photo: null, allPositions: true, positions: [] },
            { personId: carla.person.id, name: "Carla Dias", photo: null, allPositions: true, positions: [] },
            { personId: davi.person.id, name: "Davi Rocha", photo: null, allPositions: true, positions: [] },
        ]);
        expect(await peopleNames(member.context, sound.id, { search: "dav" })).toEqual(["Davi Rocha"]);
    });

    it("is added once: adding someone already serving changes nothing", async () => {
        const { context, sound, carla } = await churchWithPeople();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.person_added"],
        });

        await addMinistryPerson(context, sound.id, { personId: carla.person.id });
        await expect(addMinistryPerson(context, sound.id, { personId: carla.person.id })).resolves.toEqual({
            person: expect.objectContaining({ personId: carla.person.id }),
            added: false,
        });

        expect(await peopleNames(context, sound.id)).toEqual(["Carla Dias"]);
        const { data: entries } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: carla.person.id }));
        expect(entries.filter(({ action }) => action === "ministry.person-add")).toHaveLength(1);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(deliveries).toHaveLength(1);
    });

    it("is chosen among the Church's active Persons: anyone else is not found", async () => {
        const { church, context, sound, ana } = await churchWithPeople();
        const inactive = await personWithoutLogin(church, { name: "Inactive", phone: "+5511911112222", active: false });
        const other = await administeredChurch("Vila Nova");
        const elsewhere = await personWithoutLogin(other.church, { name: "Elsewhere", phone: "+5511933334444" });
        const stranger = await regularLogin();
        await deactivateLink(ana.link);

        for (const personId of [inactive.person.id, elsewhere.person.id, stranger.login.personId, ana.login.personId, "unknown"]) {
            await expect(addMinistryPerson(context, sound.id, { personId })).rejects.toMatchObject({
                status: 404,
                code: "MINISTRY_PERSON_CANDIDATE_NOT_FOUND",
            });
        }
        expect(await peopleNames(context, sound.id)).toEqual([]);
    });

    it("is found by name among the active Persons not serving yet: id, name and photo only", async () => {
        const { church, context, admin, sound, ana, bruno } = await churchWithPeople();
        await addMinistryPerson(context, sound.id, { personId: bruno.login.personId });
        await personWithoutLogin(church, { name: "Ana Inactive", phone: "+5511955556666", active: false });
        await personWithoutLogin((await administeredChurch("Vila Nova")).church, { name: "Ana Elsewhere", phone: "+5511977778888" });

        expect(await peopleCandidateNames(context, sound.id)).toEqual(
            [admin.login.name, "Ana Souza", "Carla Dias", "Davi Rocha"].toSorted((a, b) => a.localeCompare(b)),
        );
        expect(await peopleCandidateNames(context, sound.id, { search: "ana" })).toEqual(["Ana Souza"]);
        // Never by e-mail
        expect(await peopleCandidateNames(context, sound.id, { search: "@example" })).toEqual([]);
        // "Login N" (the administrator), Ana Souza and Davi Rocha have an "o"; Bruno already serves
        const { data, pagination } = await listPeopleCandidates(
            context,
            sound.id,
            listPeopleCandidatesQuery.parse({ search: "o", pageSize: 1 }),
        );
        expect(data).toEqual([{ personId: ana.login.personId, name: "Ana Souza", photo: null }]);
        expect(pagination.total).toBe(3);
    });

    it("is managed by the Ministry's leaders too, while leading another Ministry or just being linked gives nothing", async () => {
        const { church, context, sound, music, ana, bruno, carla } = await churchWithPeople();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        const leader = await contextOf(ana, church);

        await addMinistryPerson(leader, sound.id, { personId: carla.person.id });
        expect(await peopleCandidateNames(leader, sound.id, { search: "bruno" })).toEqual(["Bruno Lima"]);
        expect(await standings(leader)).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Sound", leading: true })]));
        await expect(addMinistryPerson(leader, music.id, { personId: carla.person.id })).rejects.toMatchObject({ status: 403 });
        await expect(removeMinistryPerson(bruno.context, sound.id, carla.person.id)).rejects.toMatchObject({ status: 403 });
        await expect(listPeopleCandidates(bruno.context, sound.id, listPeopleCandidatesQuery.parse({}))).rejects.toMatchObject({
            status: 403,
        });
        // The leader sees the contacts of who serves in the Ministry they lead
        const { data } = await listMinistryPeople(leader, sound.id, listMinistryPeopleQuery.parse({}));
        expect(data).toEqual([expect.objectContaining({ name: "Carla Dias", phone: "+5511987654321" })]);
        await removeMinistryPerson(leader, sound.id, carla.person.id);
        expect(await peopleNames(context, sound.id)).toEqual([]);
    });

    it("can be left by a person serving, but never joined by one", async () => {
        const { church, context, sound, bruno } = await churchWithPeople();

        await expect(addMinistryPerson(bruno.context, sound.id, { personId: bruno.login.personId })).rejects.toMatchObject({
            status: 403,
        });
        await addMinistryPerson(context, sound.id, { personId: bruno.login.personId });
        const serving = await contextOf(bruno, church);
        expect(await resolveMinistryContext(serving, sound.id)).toMatchObject({ serving: true });
        expect((await standings(serving)).find(({ name }) => name === "Sound")).toMatchObject({ canManageLeaders: false });

        await removeMinistryPerson(serving, sound.id, bruno.login.personId);

        expect(await peopleNames(context, sound.id)).toEqual([]);
        await expect(removeMinistryPerson(serving, sound.id, bruno.login.personId)).rejects.toMatchObject({
            status: 404,
            code: "MINISTRY_PERSON_NOT_FOUND",
        });
    });

    it("is read-only for the Instance administrator, who sees the contacts, until named the Church's administrator", async () => {
        const { church, context, sound, carla } = await churchWithPeople();
        await addMinistryPerson(context, sound.id, { personId: carla.person.id });
        const instance = await instanceAdministrator();
        const readOnly = await contextOf(instance, church);

        const { data } = await listMinistryPeople(readOnly, sound.id, listMinistryPeopleQuery.parse({}));
        expect(data).toEqual([expect.objectContaining({ name: "Carla Dias", phone: "+5511987654321", active: true })]);
        await expect(removeMinistryPerson(readOnly, sound.id, carla.person.id)).rejects.toMatchObject({ status: 403 });
        await expect(addMinistryPerson(readOnly, sound.id, { personId: carla.person.id })).rejects.toMatchObject({ status: 403 });
    });

    it("keeps a deactivated Person's mark, out of the list except for its leaders and administrators, who filter for them", async () => {
        const { church, context, sound, ana, carla } = await churchWithPeople();
        await addMinistryPerson(context, sound.id, { personId: ana.login.personId });
        await addMinistryPerson(context, sound.id, { personId: carla.person.id });
        const member = await linkedLogin(church, "Eva Member");

        await updatePerson(context, carla.person.id, { active: false });

        expect(await peopleNames(context, sound.id)).toEqual(["Ana Souza"]);
        expect(await peopleNames(member.context, sound.id)).toEqual(["Ana Souza"]);
        const { data } = await listMinistryPeople(context, sound.id, listMinistryPeopleQuery.parse({ filter: "inactive" }));
        expect(data).toEqual([expect.objectContaining({ personId: carla.person.id, active: false })]);
        await expect(
            listMinistryPeople(member.context, sound.id, listMinistryPeopleQuery.parse({ filter: "inactive" })),
        ).rejects.toMatchObject({
            status: 403,
        });
        // An administrator may still remove them; reactivating gives back where they served
        await updatePerson(context, carla.person.id, { active: true });
        expect(await peopleNames(context, sound.id)).toEqual(["Ana Souza", "Carla Dias"]);
    });

    it("ends with its Ministry, with no per-person event", async () => {
        const { context, sound, carla } = await churchWithPeople();
        await addMinistryPerson(context, sound.id, { personId: carla.person.id });
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.person_removed", "ministry.deleted"],
        });

        await deleteMinistry(context, sound.id);

        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(deliveries.map(({ eventType }) => eventType)).toEqual(["ministry.deleted"]);
        // A new Ministry with the same name starts with no one serving
        const again = await createMinistry(context, input({ name: "Sound" }));
        expect(await peopleNames(context, again.id)).toEqual([]);
        expect(await peopleCandidateNames(context, again.id, { search: "carla" })).toEqual(["Carla Dias"]);
    });

    it("records additions and removals (whether the person left) and sends `ministry.person_added` and `_removed`", async () => {
        const { church, context, admin, sound, bruno, carla } = await churchWithPeople();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/advenia",
            description: null,
            events: ["ministry.person_added", "ministry.person_removed"],
        });

        await addMinistryPerson(context, sound.id, { personId: carla.person.id });
        await addMinistryPerson(context, sound.id, { personId: bruno.login.personId });
        await removeMinistryPerson(context, sound.id, carla.person.id);
        await removeMinistryPerson(await contextOf(bruno, church), sound.id, bruno.login.personId);

        // On each Person's entries, naming the Ministry
        const entriesOf = async (personId: string) =>
            (await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: personId }))).data
                .filter(({ action }) => action.startsWith("ministry.person-"))
                .map(({ action, entity, user, metadata }) => ({ action, entity, userId: user?.id, metadata }))
                .toReversed();
        expect(await entriesOf(carla.person.id)).toEqual([
            { action: "ministry.person-add", entity: "person", userId: admin.login.id, metadata: { ministryId: sound.id } },
            { action: "ministry.person-remove", entity: "person", userId: admin.login.id, metadata: { ministryId: sound.id, left: false } },
        ]);
        expect(await entriesOf(bruno.login.personId)).toEqual([
            { action: "ministry.person-add", entity: "person", userId: admin.login.id, metadata: { ministryId: sound.id } },
            { action: "ministry.person-remove", entity: "person", userId: bruno.login.id, metadata: { ministryId: sound.id, left: true } },
        ]);
        const { data: deliveries } = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        const carlaRef = { ministryId: sound.id, person: { personId: carla.person.id, name: "Carla Dias", photo: null } };
        const brunoRef = { ministryId: sound.id, person: { personId: bruno.login.personId, name: "Bruno Lima", photo: null } };
        expect(deliveries.map(({ eventType, payload }) => ({ eventType, data: (payload as { data: unknown }).data })).toReversed()).toEqual(
            [
                { eventType: "ministry.person_added", data: carlaRef },
                { eventType: "ministry.person_added", data: brunoRef },
                { eventType: "ministry.person_removed", data: carlaRef },
                { eventType: "ministry.person_removed", data: brunoRef },
            ],
        );
    });

    it("doesn't make a leader: leaders are named only among Persons with a login", async () => {
        const { context, sound, carla } = await churchWithPeople();
        await addMinistryPerson(context, sound.id, { personId: carla.person.id });

        await expect(nameMinistryLeader(context, sound.id, { personId: carla.person.id })).rejects.toMatchObject({
            status: 409,
            code: "PERSON_WITHOUT_LOGIN",
        });
        expect(await candidateNames(context, sound.id, { search: "carla" })).toEqual([]);
        expect(await leaderNames(context, sound.id)).toEqual([]);
    });
});

describe("The Ministry note", () => {
    it("is written by the Ministry's leaders and the Church administrators, up to 300 characters, blank clearing it", async () => {
        const { church, context, sound, music, ana, bruno } = await churchWithMinistries();
        await nameMinistryLeader(context, sound.id, { personId: ana.login.personId });
        const leader = await contextOf(ana, church);

        expect(await updateMinistry(leader, sound.id, changes({ note: "  Arrive 30 minutes early. " }))).toMatchObject({
            note: "Arrive 30 minutes early.",
        });
        expect(await getMinistry(context, sound.id)).toMatchObject({ note: "Arrive 30 minutes early." });
        // Only the note: the rest of the Ministry is the administrators'
        await expect(updateMinistry(leader, sound.id, changes({ note: "x", name: "Audio" }))).rejects.toMatchObject({ status: 403 });
        // Another Ministry's, or by someone who leads none
        await expect(updateMinistry(leader, music.id, changes({ note: "x" }))).rejects.toMatchObject({ status: 403 });
        await expect(updateMinistry(bruno.context, sound.id, changes({ note: "x" }))).rejects.toMatchObject({ status: 403 });
        expect(await updateMinistry(context, music.id, changes({ note: "Bring water." }))).toMatchObject({ note: "Bring water." });
        expect(await updateMinistry(context, sound.id, changes({ note: " " }))).toMatchObject({ note: null });
        expect(() => changes({ note: "x".repeat(301) })).toThrow();
    });
});

describe("Person Positions in a Ministry", () => {
    it("defaults newly added people to any Position even when explicit Positions exist, and updates specific Positions and back with anonymized audit entries", async () => {
        const { church, context, admin, music, ana, bruno } = await churchWithPeople();
        const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 1 });
        const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 2 });
        const guitar = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });

        await addMinistryPerson(context, music.id, { personId: ana.login.personId });

        const initial = (await listMinistryPeople(context, music.id, listMinistryPeopleQuery.parse({}))).data;
        expect(initial).toEqual([
            expect.objectContaining({
                personId: ana.login.personId,
                allPositions: true,
                positions: [],
                hasNoActivePositions: false,
            }),
        ]);

        // Restrict to Vocals and Guitar (returned alphabetically)
        const restricted = await updateMinistryPersonPositions(
            context,
            music.id,
            ana.login.personId,
            updateMinistryPersonPositionsSchema(noTranslation).parse({
                allPositions: false,
                positionIds: [vocals.id, guitar.id, vocals.id],
            }),
        );
        expect(restricted).toMatchObject({
            personId: ana.login.personId,
            allPositions: false,
            positions: [
                { id: guitar.id, name: "Guitar" },
                { id: vocals.id, name: "Vocals" },
            ],
            hasNoActivePositions: false,
        });

        // Everyone linked to the Church sees the specific Positions, never hasNoActivePositions
        const memberSeen = (await listMinistryPeople(bruno.context, music.id, listMinistryPeopleQuery.parse({}))).data;
        expect(memberSeen).toEqual([
            {
                personId: ana.login.personId,
                name: "Ana Souza",
                photo: null,
                allPositions: false,
                positions: [
                    { id: guitar.id, name: "Guitar" },
                    { id: vocals.id, name: "Vocals" },
                ],
            },
        ]);

        // Switch back to any Position
        const backToAny = await updateMinistryPersonPositions(
            context,
            music.id,
            ana.login.personId,
            updateMinistryPersonPositionsSchema(noTranslation).parse({ allPositions: true }),
        );
        expect(backToAny).toMatchObject({
            personId: ana.login.personId,
            allPositions: true,
            positions: [],
            hasNoActivePositions: false,
        });

        // Verify anonymized audit entries (IDs and mode only, no personal or Position names)
        const { data: logs } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: ana.login.personId }));
        const positionLogs = logs
            .filter(({ action }) => action === "ministry.personPositionsUpdated")
            .map(({ action, entity, user, metadata }) => ({ action, entity, userId: user?.id, metadata }))
            .toReversed();
        expect(positionLogs).toEqual([
            {
                action: "ministry.personPositionsUpdated",
                entity: "person",
                userId: admin.login.id,
                metadata: {
                    ministryId: music.id,
                    personId: ana.login.personId,
                    allPositions: false,
                    positionIds: [guitar.id, vocals.id].toSorted(),
                },
            },
            {
                action: "ministry.personPositionsUpdated",
                entity: "person",
                userId: admin.login.id,
                metadata: {
                    ministryId: music.id,
                    personId: ana.login.personId,
                    allPositions: true,
                    positionIds: [],
                },
            },
        ]);

        // Ministry leader can update their own Ministry too, with optimistic concurrency (412 on stale version)
        await nameMinistryLeader(context, music.id, { personId: bruno.login.personId });
        const musicLeader = await contextOf(bruno, church);
        await expect(
            updateMinistryPersonPositions(
                musicLeader,
                music.id,
                ana.login.personId,
                { allPositions: false, positionIds: [keyboard.id] },
                restricted.updatedAt,
            ),
        ).rejects.toMatchObject({ status: 412, code: "STALE_RESOURCE" });

        const byLeader = await updateMinistryPersonPositions(
            musicLeader,
            music.id,
            ana.login.personId,
            { allPositions: false, positionIds: [keyboard.id] },
            backToAny.updatedAt,
        );
        expect(byLeader).toMatchObject({
            allPositions: false,
            positions: [{ id: keyboard.id, name: "Keyboard" }],
            hasNoActivePositions: false,
            updatedAt: expect.any(Date),
        });
        expect(byLeader.updatedAt!.getTime()).toBeGreaterThan(backToAny.updatedAt!.getTime());
    });

    it("rejects empty lists, archived Positions, Positions from another Ministry, unknown Positions, and people not actively serving", async () => {
        const { context, music, sound, ana, bruno, carla } = await churchWithPeople();
        const guitar = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });
        const archived = await createPosition(context, music.id, { name: "Flute", defaultCoverage: 1 });
        await archivePosition(context, music.id, archived.id);
        const mixer = await createPosition(context, sound.id, { name: "Mixer", defaultCoverage: 1 });
        await addMinistryPerson(context, music.id, { personId: ana.login.personId });
        await addMinistryPerson(context, music.id, { personId: carla.person.id });
        await updatePerson(context, carla.person.id, { active: false });

        // Empty list rejected by schema and by service
        expect(() => updateMinistryPersonPositionsSchema(noTranslation).parse({ allPositions: false, positionIds: [] })).toThrow();
        await expect(
            updateMinistryPersonPositions(context, music.id, ana.login.personId, { allPositions: false, positionIds: [] }),
        ).rejects.toMatchObject({ status: 400, code: "MINISTRY_PERSON_POSITIONS_REQUIRED" });

        // Archived, other Ministry, unknown, or implicit Position IDs rejected
        for (const badId of [archived.id, mixer.id, "unknown-position", `implicit:${music.id}`]) {
            await expect(
                updateMinistryPersonPositions(context, music.id, ana.login.personId, { allPositions: false, positionIds: [badId] }),
            ).rejects.toMatchObject({ status: 400, code: "MINISTRY_PERSON_POSITION_INVALID" });
            await expect(
                updateMinistryPersonPositions(context, music.id, ana.login.personId, {
                    allPositions: false,
                    positionIds: [guitar.id, badId],
                }),
            ).rejects.toMatchObject({ status: 400, code: "MINISTRY_PERSON_POSITION_INVALID" });
        }

        // Person not serving in the Ministry or inactive Link -> 404
        for (const personId of [bruno.login.personId, carla.person.id, "unknown-person"]) {
            await expect(updateMinistryPersonPositions(context, music.id, personId, { allPositions: true })).rejects.toMatchObject({
                status: 404,
                code: "MINISTRY_PERSON_NOT_FOUND",
            });
        }
    });

    it("covers all boundary cases: archiving Positions, implicit-only Ministry, adding Positions later, removing and re-adding, and permissions", async () => {
        const { church, context, music, sound, ana, bruno, carla } = await churchWithPeople();

        // Creating explicit Positions later: Person added before explicit Positions stays on allPositions = true
        await addMinistryPerson(context, music.id, { personId: carla.person.id });
        const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 1 });
        const guitar = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });
        const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 1 });
        expect(
            (await listMinistryPeople(context, music.id, listMinistryPeopleQuery.parse({}))).data.find(
                (p) => p.personId === carla.person.id,
            ),
        ).toMatchObject({ allPositions: true, positions: [], hasNoActivePositions: false });

        // Archiving a Person's only Position keeps allPositions = false with hasNoActivePositions = true
        await addMinistryPerson(context, music.id, { personId: ana.login.personId });
        await addMinistryPerson(context, music.id, { personId: bruno.login.personId });
        await updateMinistryPersonPositions(context, music.id, ana.login.personId, { allPositions: false, positionIds: [guitar.id] });
        await updateMinistryPersonPositions(context, music.id, bruno.login.personId, {
            allPositions: false,
            positionIds: [guitar.id, vocals.id],
        });
        await archivePosition(context, music.id, guitar.id);

        const afterArchiveOne = (await listMinistryPeople(context, music.id, listMinistryPeopleQuery.parse({}))).data;
        expect(afterArchiveOne.find((p) => p.personId === ana.login.personId)).toMatchObject({
            allPositions: false,
            positions: [],
            hasNoActivePositions: true,
        });
        // Archiving one of several Positions keeps remaining active Positions with hasNoActivePositions = false
        expect(afterArchiveOne.find((p) => p.personId === bruno.login.personId)).toMatchObject({
            allPositions: false,
            positions: [{ id: vocals.id, name: "Vocals" }],
            hasNoActivePositions: false,
        });

        // Implicit-only Ministry: once all explicit Positions are archived, hasNoActivePositions is false
        await archivePosition(context, music.id, keyboard.id);
        await archivePosition(context, music.id, vocals.id);
        const afterArchiveAll = (await listMinistryPeople(context, music.id, listMinistryPeopleQuery.parse({}))).data;
        expect(afterArchiveAll.find((p) => p.personId === ana.login.personId)).toMatchObject({
            allPositions: false,
            positions: [],
            hasNoActivePositions: false,
        });

        // Removing and re-adding a Person resets them to allPositions = true with no carried-over selections
        const drums = await createPosition(context, music.id, { name: "Drums", defaultCoverage: 1 });
        await updateMinistryPersonPositions(context, music.id, ana.login.personId, { allPositions: false, positionIds: [drums.id] });
        await removeMinistryPerson(context, music.id, ana.login.personId);
        await addMinistryPerson(context, music.id, { personId: ana.login.personId });
        const afterReAdd = (await listMinistryPeople(context, music.id, listMinistryPeopleQuery.parse({}))).data.find(
            (p) => p.personId === ana.login.personId,
        );
        expect(afterReAdd).toMatchObject({ allPositions: true, positions: [], hasNoActivePositions: false });

        // Permissions & scope: Sound leader, regular member, and Instance admin without Church role are all refused
        await nameMinistryLeader(context, sound.id, { personId: bruno.login.personId });
        const soundLeader = await contextOf(bruno, church);
        const member = await linkedLogin(church, "Eva Member");
        const instance = await instanceAdministrator();
        const instanceReadOnly = await contextOf(instance, church);

        for (const unauthorized of [soundLeader, member.context, instanceReadOnly]) {
            await expect(
                updateMinistryPersonPositions(unauthorized, music.id, ana.login.personId, { allPositions: false, positionIds: [drums.id] }),
            ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        }
        // Instance administrator sees contacts/active on list, never hasNoActivePositions (not a manager)
        const instanceList = (await listMinistryPeople(instanceReadOnly, music.id, listMinistryPeopleQuery.parse({}))).data;
        expect(instanceList[0]).not.toHaveProperty("hasNoActivePositions");
    });
});
