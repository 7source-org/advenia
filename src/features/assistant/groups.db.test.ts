import { beforeEach, expect, it, vi } from "vitest";
import { actorFor, apiKeyActorFor, linkLogin, ministryRow, regularLogin, administeredChurch } from "@test/db/factories";
import { connectedChurch } from "@test/db/whatsapp";
import { db } from "@/lib/db";
import { requestOutbound } from "@/lib/webhooks/http";
import { resolveChurchContext } from "@/features/churches/service";
import { getGroup, listGroups, listProviderGroups, registerGroup, updateGroup } from "./groups";

vi.mock("@/lib/webhooks/http", { spy: true });
beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
});

const sound = "120363000000000001@g.us";
const music = "120363000000000002@g.us";

/** An EvolutionAPI Church whose connected number takes part in the given groups (by identifier and name). */
async function church(groups: Record<string, string> = { [sound]: "Sound team", [music]: "Music team" }) {
    const state = await connectedChurch();
    const provider = vi.mocked(requestOutbound).getMockImplementation()!;
    const listed = { ...groups };
    vi.mocked(requestOutbound).mockImplementation(async (url, options) => {
        if (url.pathname === `/group/fetchAllGroups/advenia-${state.church.id}`)
            return { status: 200, body: JSON.stringify(Object.entries(listed).map(([id, subject]) => ({ id, subject, size: 3 }))) };
        return provider(url, options);
    });
    return { ...state, listed };
}

it("registers a group strictly by its identifier in the Church's connection, never by its name", async () => {
    const state = await church();
    expect((await listProviderGroups(state.context)).map((g) => [g.providerId, g.name, g.groupId])).toEqual([
        [sound, "Sound team", null],
        [music, "Music team", null],
    ]);
    const group = await registerGroup(state.context, { providerId: sound, ministryIds: [state.welcome.id], operations: ["schedule"] });
    expect(group).toMatchObject({ providerId: sound, name: "Sound team", enabled: true, ministryIds: [state.welcome.id] });
    expect((await listProviderGroups(state.context)).find((g) => g.providerId === sound)?.groupId).toBe(group.id);
    // A group the number is not in, or one already registered, is refused
    await expect(registerGroup(state.context, { providerId: "120363000000000009@g.us" })).rejects.toMatchObject({
        status: 409,
        code: "AI_GROUP_NOT_JOINED",
    });
    await expect(registerGroup(state.context, { providerId: sound })).rejects.toMatchObject({ status: 409, code: "AI_GROUP_REGISTERED" });
    // Renamed in WhatsApp, it keeps its registration; a replacement with the old name is another group
    delete state.listed[sound];
    state.listed[sound] = "Sound & light";
    state.listed["120363000000000003@g.us"] = "Sound team";
    const listed = await listProviderGroups(state.context);
    expect(listed.find((g) => g.providerId === sound)).toMatchObject({ name: "Sound & light", groupId: group.id });
    expect(listed.find((g) => g.providerId === "120363000000000003@g.us")?.groupId).toBeNull();
    expect((await getGroup(state.context, group.id)).name).toBe("Sound & light");
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "assistant.group-registered" } });
    expect(audit).toMatchObject({ churchId: state.church.id, entityId: group.id });
    expect(JSON.stringify(audit.metadata)).not.toContain("Sound");
});

it("enables, disables and narrows a group with optimistic concurrency, refusing another Church's Ministry", async () => {
    const state = await church();
    const group = await registerGroup(state.context, { providerId: music });
    const disabled = await updateGroup(state.context, group.id, { enabled: false }, group.updatedAt);
    expect(disabled.enabled).toBe(false);
    await expect(updateGroup(state.context, group.id, { enabled: true }, group.updatedAt)).rejects.toMatchObject({ status: 412 });
    const other = await administeredChurch({ name: "Hill Church" });
    const foreign = await ministryRow(other.church, "Elsewhere");
    await expect(updateGroup(state.context, group.id, { ministryIds: [foreign.id] })).rejects.toMatchObject({
        status: 400,
        code: "AI_GROUP_MINISTRY",
    });
    const narrowed = await updateGroup(state.context, group.id, { ministryIds: [state.music.id], operations: ["schedule", "services"] });
    expect(narrowed).toMatchObject({ enabled: false, ministryIds: [state.music.id], operations: ["schedule", "services"] });
    expect((await listGroups(state.context, { page: 1, pageSize: 10 })).data.map((g) => g.id)).toEqual([group.id]);
    const audits = await db.auditLog.findMany({ where: { action: "assistant.group-updated" }, orderBy: { createdAt: "asc" } });
    expect(audits.map((a) => a.metadata)).toEqual([
        { fields: ["enabled"], enabled: false },
        { fields: ["ministryIds", "operations"], ministries: 1, operations: 2 },
    ]);
});

it("is for the Church's own administrators in a session, on EvolutionAPI only", async () => {
    const state = await church();
    const group = await registerGroup(state.context, { providerId: sound });
    // A Ministry leader of this Church
    const { login: leader } = await regularLogin({ name: "Leader" });
    const link = await linkLogin(leader, state.church);
    await db.ministryLeader.create({ data: { ministryId: state.music.id, linkId: link.id } });
    const led = await resolveChurchContext(actorFor(leader), { id: state.church.id });
    await expect(listGroups(led, { page: 1, pageSize: 10 })).rejects.toMatchObject({ status: 403 });
    await expect(updateGroup(led, group.id, { enabled: false })).rejects.toMatchObject({ status: 403 });
    // An administrator of another Church
    const other = await administeredChurch({ name: "Hill Church" });
    await expect(resolveChurchContext(other.context.actor, { id: state.church.id })).rejects.toMatchObject({ status: 404 });
    await expect(getGroup(other.context, group.id)).rejects.toMatchObject({ status: 404 });
    // An API key of this Church's administrator
    const keyed = await resolveChurchContext(apiKeyActorFor({ id: state.context.actor.userId }), { id: state.church.id });
    await expect(registerGroup(keyed, { providerId: music })).rejects.toMatchObject({ status: 403 });
    // A Church on Meta has no groups to list or register
    await db.church.update({ where: { id: state.church.id }, data: { whatsappProvider: "meta" } });
    await expect(listProviderGroups(state.context)).rejects.toMatchObject({ status: 409, code: "AI_GROUPS_UNAVAILABLE" });
    await expect(registerGroup(state.context, { providerId: music })).rejects.toMatchObject({ code: "AI_GROUPS_UNAVAILABLE" });
});
