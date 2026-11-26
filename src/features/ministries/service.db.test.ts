import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import {
    type AddFromMinistryCatalogFormValues,
    type CreateMinistryFormValues,
    MINISTRY_COLORS,
    type UpdateMinistryFormValues,
    addFromMinistryCatalogSchema,
    createMinistrySchema,
    listMinistriesQuery,
    updateMinistrySchema,
} from "./schemas";
import {
    addFromMinistryCatalog,
    createMinistry,
    deleteMinistry,
    getMinistry,
    getMinistryCatalog,
    listMinistries,
    suggestedMinistryColor,
    updateMinistry,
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
                createdAt: expect.any(Date),
                updatedAt: expect.any(Date),
            },
            {
                id: expect.any(String),
                name: "Louvor",
                description: null,
                icon: "music",
                color: "violet",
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
        expect(await names(spanish)).toEqual(["Recepción", "Recepção"]);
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
