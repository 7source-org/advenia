import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext } from "@/features/churches/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { type CreateMinistryFormValues, MINISTRY_COLORS, createMinistrySchema, listMinistriesQuery } from "./schemas";
import { createMinistry, getMinistry, listMinistries, suggestedMinistryColor } from "./service";

// The service receives validated input: parse it as the action and the route do (messages don't matter here)
const noTranslation = ((key: string) => key) as never;
const input = (values: CreateMinistryFormValues) => createMinistrySchema(noTranslation).parse(values);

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
