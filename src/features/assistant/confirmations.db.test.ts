import { getAI } from "./service";
import { beforeEach, expect, it, vi } from "vitest";
import { apiKeyActorFor, instanceAdministrator, linkLogin, regularLogin } from "@test/db/factories";
import {
    assistantInstance as instance,
    assistantPerson as person,
    call,
    chatter,
    collect,
    ended,
    offered,
    replies,
    toolResults,
} from "@test/db/assistant";
import { stream } from "@/lib/integrations/ai/client";
import { db } from "@/lib/db";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader, removeMinistryLeader } from "@/features/ministries/service";
import { getPerson } from "@/features/persons/service";
import { createPosition } from "@/features/positions/service";
import { addAssignment, getSchedule } from "@/features/schedules/service";
import { createService } from "@/features/services/service";
import { approveConfirmation, getConfirmation, listConfirmations, rejectConfirmation } from "./confirmations";
import { createConversation, listMessages, sendMessage } from "./conversations";
import { getChurchAssistant, updateChurchAssistant } from "./access";
import type { Actor } from "@/lib/auth";
import { actions } from "./actions";
import { operationNames, operations } from "./operations";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
beforeEach(() => vi.mocked(stream).mockReset());

const asked = "Please publish the Sound Schedule for the Divine Service";
const open = { page: 1, pageSize: 50, status: "open" } as const;
const minutes = (n: number) => n * 60_000;

/**
 * A Church whose administrator chats, with Sound (led by Sam, who chats too), a Divine Service needing a Desk, and a
 * Draft with Ann on it.
 */
async function church() {
    // A window holding every tool an administrator may use.
    await instance([{ id: "main", context: 65536 }]);
    const admin = await person();
    await updateChurch(admin.context.actor, admin.church.id, { requireConsent: false });
    const ctx = await resolveChurchContext(admin.actor, { id: admin.church.id });
    const sound = await createMinistry(ctx, { name: "Sound", icon: "users", description: null });
    const desk = await createPosition(ctx, sound.id, { name: "Desk", defaultCoverage: 2 });
    const member = async (name: string) => {
        const { login } = await regularLogin({ name, email: `${name.toLowerCase()}@example.org` });
        await linkLogin(login, admin.church);
        await addMinistryPerson(ctx, sound.id, { personId: login.personId });
        return login;
    };
    const sam = await member("Sam");
    await nameMinistryLeader(ctx, sound.id, { personId: sam.personId });
    const ann = await member("Ann");
    const bob = await member("Bob");
    const service = await createService(ctx, {
        name: "Divine Service",
        localDate: "2028-12-09",
        startTime: "10:30",
        endTime: "12:00",
        endsNextDay: false,
        ministries: [{ ministryId: sound.id, positions: [{ positionId: desk.id }] }],
    });
    const key = { serviceId: service.id, ministryId: sound.id };
    await addAssignment(ctx, key, { positionId: desk.id, personId: ann.personId });
    return { admin, ctx, sound, desk, sam, ann, bob, key, leader: await chatter(sam, admin.church) };
}
type Church = Awaited<ReturnType<typeof church>>;

/** The Person asks for an action the model calls; the confirmation it proposed, if any. */
async function request(actor: Actor, linkId: string, tool: string, input: object, content = asked) {
    replies([call(tool, { request: content, ...input })], ["It awaits your approval."]);
    const conversation = await createConversation(actor, linkId, {});
    const reply = ended(await collect(sendMessage(actor, linkId, conversation.id, { content })));
    const block = reply.blocks.find((b) => b.type === "confirmation");
    return { reply, conversation, id: block?.type === "confirmation" ? block.id : null };
}
const publish = (c: Church, actor = c.admin.actor, linkId = c.admin.linkId) => request(actor, linkId, "publish_schedule", c.key);
const approve = (actor: Actor, linkId: string, id: string, channel: "conversation" | "authenticated" = "conversation", secrets = {}) =>
    approveConfirmation(actor, linkId, id, { secrets }, { channel });
const status = async (c: Church) => (await getSchedule(c.ctx, c.key)).status;
const failure = (promise: Promise<unknown>) =>
    promise.then(
        () => null,
        (error: { status: number; code: string; details?: unknown }) => error,
    );
const policy = (c: Church, change: Parameters<typeof updateChurchAssistant>[1]) => updateChurchAssistant(c.ctx, change);

it("confirms every action as an operation of its own, and every operation is an action or the reads", () => {
    expect(actions.map((a) => a.name).toSorted()).toEqual(operationNames.filter((name) => operations[name].group !== "read").toSorted());
    expect(actions.every((a) => a.impact === "action" && a.prepare)).toBe(true);
    expect(actions.map((a) => a.name)).toEqual(expect.arrayContaining(["accept_swap", "refuse_swap", "withdraw_swap"]));
});

it("ships the specified defaults, lets administrators change and restore them, and audits every change", async () => {
    const c = await church();
    const settings = await getChurchAssistant(c.ctx);
    expect(settings.policies).toEqual({});
    expect(settings.confirmationMinutes).toBe(15);

    await policy(c, { policies: { publish_schedule: "authenticated", record_my_unavailability: "disabled" }, confirmationMinutes: 30 });
    expect((await getChurchAssistant(c.ctx)).policies).toEqual({ publish_schedule: "authenticated", record_my_unavailability: "disabled" });
    await policy(c, { policies: {}, confirmationMinutes: 15 });
    expect((await getChurchAssistant(c.ctx)).policies).toEqual({});

    const logs = await db.auditLog.findMany({
        where: { churchId: c.admin.church.id, action: "church.assistant-updated" },
        orderBy: { createdAt: "asc" },
    });
    expect(logs.slice(-2).map((l) => l.metadata)).toEqual([
        expect.objectContaining({ policies: { publish_schedule: "authenticated", record_my_unavailability: "disabled" } }),
        expect.objectContaining({ policies: {} }),
    ]);

    // A disabled operation is never offered; read operations stay available.
    await policy(c, { policies: { record_my_unavailability: "disabled" } });
    const turn = replies(["Fine."]);
    await collect(
        sendMessage(c.admin.actor, c.admin.linkId, (await createConversation(c.admin.actor, c.admin.linkId, {})).id, {
            content: "What are my Assignments?",
        }),
    );
    expect(offered(turn[0]!)).not.toContain("record_my_unavailability");
    expect(offered(turn[0]!)).toContain("my_assignments");
});

it("proposes a publication for approval in the conversation and publishes it once approved", async () => {
    const c = await church();
    const { id, reply, conversation } = await publish(c);
    expect(id).toBeTruthy();
    expect(await status(c)).toBe("draft");
    const [pending] = (await listConfirmations(c.admin.actor, c.admin.linkId, open)).data;
    expect(pending).toMatchObject({
        id,
        status: "pending",
        mode: "conversation",
        operation: "publish_schedule",
        conversationId: conversation.id,
    });
    expect(pending!.title).toContain("Sound");
    expect(pending!.lines).toEqual([expect.stringContaining("Ann")]);
    expect(reply.content).toBe("It awaits your approval.");

    const done = await approve(c.admin.actor, c.admin.linkId, id!);
    expect(done).toMatchObject({ status: "executed", outcome: { ok: true } });
    expect(await status(c)).toBe("published");
    // The conversation tells what happened.
    const messages = (await listMessages(c.admin.actor, c.admin.linkId, conversation.id, { page: 1, pageSize: 10 })).data;
    expect(messages[0]!.content).toBe(done.outcome!.text);
    expect((await listConfirmations(c.admin.actor, c.admin.linkId, open)).data).toEqual([]);
});

it("invalidates a stale publication and presents the refreshed roster, writing nothing", async () => {
    const c = await church();
    const { id } = await publish(c);
    // Another leader adds Bob to the Draft meanwhile.
    const samContext = await resolveChurchContext(c.leader.actor, { id: c.admin.church.id });
    await addAssignment(samContext, c.key, { positionId: c.desk.id, personId: c.bob.personId });

    const error = (await failure(approve(c.admin.actor, c.admin.linkId, id!))) as {
        status: number;
        code: string;
        details: { confirmation: { id: string; lines: string[]; status: string } };
    };
    expect(error).toMatchObject({ status: 409, code: "AI_CONFIRMATION_INVALIDATED" });
    expect(error.details.confirmation.lines).toEqual([expect.stringContaining("Ann"), expect.stringContaining("Bob")]);
    expect(await status(c)).toBe("draft");
    expect(await getConfirmation(c.admin.actor, c.admin.linkId, id!)).toMatchObject({ status: "invalidated", reason: "stale" });
    // The refreshed request is pending and publishes the roster it shows.
    const refreshed = error.details.confirmation;
    expect(refreshed.status).toBe("pending");
    await approve(c.admin.actor, c.admin.linkId, refreshed.id);
    expect(await status(c)).toBe("published");
});

it("re-evaluates the Church policy: tightening re-presents, disabling cancels, relaxing keeps the pending request", async () => {
    const c = await church();
    // Tightened to authenticated: the conversation approval is invalidated and re-presented in Advenia.
    const tightened = await publish(c);
    await policy(c, { policies: { publish_schedule: "authenticated" } });
    const error = (await failure(approve(c.admin.actor, c.admin.linkId, tightened.id!))) as {
        code: string;
        details: { replacedById: string };
    };
    expect(error.code).toBe("AI_CONFIRMATION_INVALIDATED");
    const replacement = await getConfirmation(c.admin.actor, c.admin.linkId, error.details.replacedById);
    expect(replacement).toMatchObject({ status: "pending", mode: "authenticated" });
    expect(await failure(approve(c.admin.actor, c.admin.linkId, replacement.id))).toMatchObject({
        status: 403,
        code: "AI_CONFIRMATION_AUTHENTICATED",
    });
    expect(await status(c)).toBe("draft");

    // Disabled: the pending request is cancelled.
    await policy(c, { policies: { publish_schedule: "disabled" } });
    expect(await failure(approve(c.admin.actor, c.admin.linkId, replacement.id, "authenticated"))).toMatchObject({
        status: 409,
        code: "AI_CONFIRMATION_CANCELLED",
    });
    expect(await status(c)).toBe("draft");

    // Relaxed to auto: the pending request still awaits approval; only a new request runs at once.
    await policy(c, { policies: {} });
    const kept = await publish(c);
    await policy(c, { policies: { publish_schedule: "auto" } });
    expect((await listConfirmations(c.admin.actor, c.admin.linkId, open)).data.map((x) => [x.id, x.status])).toEqual([
        [kept.id, "pending"],
    ]);
    expect(await status(c)).toBe("draft");
    const immediate = await publish(c);
    expect(immediate.id).toBeNull();
    expect(await status(c)).toBe("published");
});

it("recalculates the deadline from creation: shortening expires at once, lengthening never extends nor revives", async () => {
    const c = await church();
    const old = await publish(c);
    // Created 8 minutes ago under the 15-minute expiry.
    const created = new Date(Date.now() - minutes(8));
    await db.assistantConfirmation.update({
        where: { id: old.id! },
        data: { createdAt: created, expiresAt: new Date(+created + minutes(15)) },
    });
    await policy(c, { confirmationMinutes: 5 });
    expect(await failure(approve(c.admin.actor, c.admin.linkId, old.id!))).toMatchObject({ status: 409, code: "AI_CONFIRMATION_EXPIRED" });

    const fresh = await publish(c);
    const deadline = (await getConfirmation(c.admin.actor, c.admin.linkId, fresh.id!)).expiresAt;
    await policy(c, { confirmationMinutes: 30 });
    expect((await getConfirmation(c.admin.actor, c.admin.linkId, fresh.id!)).expiresAt).toEqual(deadline);
    expect(await getConfirmation(c.admin.actor, c.admin.linkId, old.id!)).toMatchObject({ status: "expired" });
    expect(await failure(approve(c.admin.actor, c.admin.linkId, old.id!))).toMatchObject({ code: "AI_CONFIRMATION_EXPIRED" });
    expect(await status(c)).toBe("draft");
});

it("keeps a shorter deadline even when nobody read the confirmation before the next policy change", async () => {
    const c = await church();
    const { id } = await publish(c);
    const createdAt = new Date(Date.now() - minutes(8));
    await db.assistantConfirmation.update({
        where: { id: id! },
        data: { createdAt, expiresAt: new Date(+createdAt + minutes(15)) },
    });
    await policy(c, { confirmationMinutes: 5 });
    await policy(c, { confirmationMinutes: 30 });
    expect(await failure(approve(c.admin.actor, c.admin.linkId, id!))).toMatchObject({ code: "AI_CONFIRMATION_EXPIRED" });
    expect(await status(c)).toBe("draft");
});

it("refreshes a bulk Consent request when a previously unasked recipient joins the Church", async () => {
    const c = await church();
    const { actor, linkId } = c.admin;
    const resend = await request(actor, linkId, "send_consent_requests", { scope: "resend" }, "Resend expired consent requests");
    expect((await getConfirmation(actor, linkId, resend.id!)).lines).toEqual([expect.stringMatching(/^0 /)]);
    const { id } = await request(actor, linkId, "send_consent_requests", { scope: "all" }, "Ask everyone for consent");
    expect(id).toBeTruthy();
    const { login } = await regularLogin({ name: "Pat", email: "pat@example.org" });
    await linkLogin(login, c.admin.church);
    expect(await failure(approve(actor, linkId, id!, "authenticated"))).toMatchObject({ code: "AI_CONFIRMATION_INVALIDATED" });
});

it("respects a policy tightened while the model was deciding to publish automatically", async () => {
    const c = await church();
    const { actor, linkId } = c.admin;
    await policy(c, { policies: { publish_schedule: "auto" } });
    const conversation = await createConversation(actor, linkId, {});
    replies(["It awaits approval."]);
    vi.mocked(stream).mockImplementationOnce(async function* () {
        await policy(c, { policies: { publish_schedule: "authenticated" } });
        yield "";
        return { calls: [{ id: "publish", name: "publish_schedule", input: { request: asked, ...c.key } }] };
    });
    await collect(sendMessage(actor, linkId, conversation.id, { content: asked }));
    expect(await status(c)).toBe("draft");
    expect((await listConfirmations(actor, linkId, open)).data).toMatchObject([{ mode: "authenticated" }]);
});

it("executes a publication approved from two channels at once exactly once, answering both alike", async () => {
    const c = await church();
    const { id } = await publish(c);
    const [web, other] = await Promise.all([approve(c.admin.actor, c.admin.linkId, id!), approve(c.admin.actor, c.admin.linkId, id!)]);
    expect(web).toMatchObject({ status: "executed" });
    expect(other).toEqual(web);
    expect(await db.auditLog.count({ where: { churchId: c.admin.church.id, action: "schedule.publish" } })).toBe(1);
    expect(await db.pendingNotification.count({ where: { churchId: c.admin.church.id } })).toBeLessThanOrEqual(1);
    expect(await db.assistantMessage.count({ where: { conversation: { linkId: c.admin.linkId }, content: web.outcome!.text } })).toBe(1);
    // Approving again later answers the same outcome, without running it again.
    expect(await approve(c.admin.actor, c.admin.linkId, id!)).toEqual(web);
});

it("keeps session-only operations in Advenia even when a Church sets them to auto", async () => {
    const c = await church();
    await policy(c, { policies: { remove_person: "auto" } });
    const { id } = await request(
        c.admin.actor,
        c.admin.linkId,
        "remove_person",
        { personId: c.bob.personId },
        "Please remove Bob from our Church",
    );
    expect(id).toBeTruthy();
    expect((await getConfirmation(c.admin.actor, c.admin.linkId, id!)).mode).toBe("authenticated");
    expect((await getConfirmation(c.admin.actor, c.admin.linkId, id!)).secrets).toEqual(["confirmation"]);
    // Not through an API key, nor in the conversation, nor without the typed name.
    expect(
        await failure(approve(apiKeyActorFor({ id: c.admin.actor.userId }), c.admin.linkId, id!, "authenticated", { confirmation: "Bob" })),
    ).toMatchObject({ status: 403 });
    expect(await failure(approve(c.admin.actor, c.admin.linkId, id!))).toMatchObject({
        status: 403,
        code: "AI_CONFIRMATION_AUTHENTICATED",
    });
    expect(await failure(approve(c.admin.actor, c.admin.linkId, id!, "authenticated"))).toMatchObject({
        status: 400,
        code: "AI_CONFIRMATION_SECRET",
    });
    await getPerson(c.ctx, c.bob.personId);
    expect(await approve(c.admin.actor, c.admin.linkId, id!, "authenticated", { confirmation: "Bob" })).toMatchObject({
        status: "executed",
    });
    expect(await failure(getPerson(c.ctx, c.bob.personId))).toMatchObject({ status: 404 });
});

it("refuses an approval after the requester lost the permission, leaving the Schedule unpublished", async () => {
    const c = await church();
    const { id } = await publish(c, c.leader.actor, c.leader.linkId);
    expect(id).toBeTruthy();
    await removeMinistryLeader(c.ctx, c.sound.id, c.sam.personId);
    expect(await failure(approve(c.leader.actor, c.leader.linkId, id!))).toMatchObject({ status: 403 });
    expect(await status(c)).toBe("draft");
});

it("lets the Person reject a pending confirmation, which never runs", async () => {
    const c = await church();
    const { id } = await publish(c);
    expect(await rejectConfirmation(c.admin.actor, c.admin.linkId, id!)).toMatchObject({ status: "rejected" });
    expect(await failure(approve(c.admin.actor, c.admin.linkId, id!))).toMatchObject({ status: 409, code: "AI_CONFIRMATION_REJECTED" });
    expect(await status(c)).toBe("draft");
    // Another Person never reaches it.
    expect(await failure(getConfirmation(c.leader.actor, c.leader.linkId, id!))).toMatchObject({ status: 404 });
    // An action the model asked for without the Person's words is refused before any proposal.
    replies([call("publish_schedule", { request: "publish it", ...c.key })], ["Ok."]);
    const turn = await createConversation(c.admin.actor, c.admin.linkId, {});
    await collect(sendMessage(c.admin.actor, c.admin.linkId, turn.id, { content: "What Services do we have in December?" }));
    expect((await listConfirmations(c.admin.actor, c.admin.linkId, open)).data).toEqual([]);
});

it("runs actions across domains through their services, with secrets only through the secure form", async () => {
    const c = await church();
    const ops = [
        "create_ministry",
        "create_position",
        "update_ministry",
        "cancel_service",
        "register_person",
        "update_church_settings",
    ] as const;
    await policy(c, { policies: Object.fromEntries(ops.map((op) => [op, "auto"])) });
    const content = "Please set up our Youth Ministry and the rest exactly as I wrote";
    const run = async (tool: string, input: object) => {
        const requests = replies([call(tool, { request: content, ...input })], ["Done."]);
        await collect(
            sendMessage(c.admin.actor, c.admin.linkId, (await createConversation(c.admin.actor, c.admin.linkId, {})).id, { content }),
        );
        const output = toolResults(requests[1]!)[0]!.output;
        return JSON.parse(output.replace(/^<data>|<\/data>$/g, "")) as Record<string, string>;
    };
    const { ministryId } = await run("create_ministry", { ministry: { name: "Youth" } });
    expect((await run("create_position", { ministryId, position: { name: "Host", defaultCoverage: 1 } })).positionId).toBeTruthy();
    expect(await run("update_ministry", { ministryId, change: { description: "Teens" } })).toEqual({ done: true });
    expect(await run("cancel_service", { serviceId: c.key.serviceId, action: "cancel" })).toEqual({ done: true, status: "cancelled" });
    expect((await run("register_person", { person: { name: "Zoe", email: "zoe@example.org" } })).personId).toBeTruthy();
    expect(await run("update_church_settings", { change: { reminderDays: [2] } })).toEqual({ done: true });

    // The export's password is never asked of a model: the action waits for the secure form.
    const { id } = await request(c.admin.actor, c.admin.linkId, "export_church", {}, "Please export all of our Church data now");
    expect(await getConfirmation(c.admin.actor, c.admin.linkId, id!)).toMatchObject({ mode: "authenticated", secrets: ["password"] });
    const confirmExport = (password: string, acknowledged: boolean) =>
        approveConfirmation(c.admin.actor, c.admin.linkId, id!, { secrets: { password }, acknowledged }, { channel: "authenticated" });
    expect(await failure(confirmExport("correct horse battery", false))).toMatchObject({ code: "CHURCH_EXPORT_NOT_ACKNOWLEDGED" });
    expect(await failure(confirmExport("short", true))).toMatchObject({ status: 400 });
    expect(await failure(confirmExport("x".repeat(129), true))).toMatchObject({ status: 400 });
    const done = await confirmExport("correct horse battery", true);
    expect(done).toMatchObject({ status: "executed", outcome: { ok: true } });
    expect(
        JSON.stringify(await db.assistantConfirmation.findMany({ select: { input: true, summary: true, outcome: true } })),
    ).not.toContain("correct horse");
});

it("waits for authenticated approval before reading the Person's Assignments", async () => {
    const c = await church();
    await policy(c, { policies: { my_assignments: "authenticated" } });
    const { actor, linkId } = c.admin;
    replies([call("my_assignments", {})], ["Waiting."]);
    const conversation = await createConversation(actor, linkId, {});
    const reply = ended(await collect(sendMessage(actor, linkId, conversation.id, { content: "Show my upcoming Assignments" })));
    expect(reply.blocks).toMatchObject([{ type: "confirmation" }]);
    const [pending] = (await listConfirmations(actor, linkId, open)).data;
    expect(pending).toMatchObject({ mode: "authenticated" });
    expect(await approve(actor, linkId, pending!.id, "authenticated")).toMatchObject({
        status: "executed",
        outcome: { blocks: [{ type: "calendar" }] },
    });
});

it("invalidates a Ministry role change when the Person is already appointed", async () => {
    const c = await church();
    const { actor, linkId } = c.admin;
    const { id } = await request(
        actor,
        linkId,
        "name_ministry_leader",
        { ministryId: c.sound.id, personId: c.ann.personId },
        "Name Ann a leader of Sound",
    );
    expect(id).toBeTruthy();
    await nameMinistryLeader(c.ctx, c.sound.id, { personId: c.ann.personId });
    expect(await failure(approve(actor, linkId, id!))).toMatchObject({ code: "AI_CONFIRMATION_INVALIDATED" });
});

it("changes Instance limits only after the Instance administrator confirms in Advenia", async () => {
    const c = await church();
    const { login } = await instanceAdministrator();
    await linkLogin(login, c.admin.church);
    const { actor, linkId } = await chatter(login, c.admin.church);
    const { id } = await request(
        actor,
        linkId,
        "update_instance_limits",
        { change: { concurrentTasks: 2 } },
        "Limit the Instance to two concurrent tasks per person",
    );
    expect(id).toBeTruthy();
    expect(await failure(approve(actor, linkId, id!))).toMatchObject({ status: 403 });
    expect((await approve(actor, linkId, id!, "authenticated")).status).toBe("executed");
    expect((await getAI(actor)).safeguards.concurrentTasks).toBe(2);
});

it("audits the proposal and its rejection once even after a retry", async () => {
    const c = await church();
    const { actor, linkId } = c.admin;
    const { id } = await publish(c);
    const pending = await getConfirmation(actor, linkId, id!);
    await rejectConfirmation(actor, linkId, id!, pending.updatedAt);
    await rejectConfirmation(actor, linkId, id!);
    const log = await db.auditLog.findMany({ where: { entityId: id! }, select: { action: true }, orderBy: { createdAt: "asc" } });
    expect(log.map((entry) => entry.action)).toEqual(["assistant.confirmation-proposed", "assistant.confirmation-rejected"]);
});

it("publishes only the reviewed monthly selection, refreshing it if the roster changed", async () => {
    const c = await church();
    const { actor, linkId } = c.admin;
    const { id } = await request(
        actor,
        linkId,
        "publish_month",
        { month: "2028-12", ministryId: c.sound.id },
        "Publish the ready Sound drafts for December 2028",
    );
    expect(id).toBeTruthy();
    await addAssignment(c.ctx, c.key, { positionId: c.desk.id, personId: c.bob.personId });
    expect(await failure(approve(actor, linkId, id!))).toMatchObject({ code: "AI_CONFIRMATION_INVALIDATED" });
    expect(await status(c)).toBe("draft");
    const { replacedById } = await getConfirmation(actor, linkId, id!);
    expect((await approve(actor, linkId, replacedById!)).status).toBe("executed");
    expect(await status(c)).toBe("published");
});

it("shows the approved Positions even without another model turn", async () => {
    const c = await church();
    await policy(c, { policies: { positions: "conversation" } });
    const { actor, linkId } = c.admin;
    replies([call("positions", { ministryId: c.sound.id })], ["Waiting."]);
    const conversation = await createConversation(actor, linkId, {});
    await collect(sendMessage(actor, linkId, conversation.id, { content: "Show the Positions in Sound" }));
    const [pending] = (await listConfirmations(actor, linkId, open)).data;
    const outcome = await approve(actor, linkId, pending!.id);
    expect(outcome.outcome?.blocks).toMatchObject([
        { type: "list", items: expect.arrayContaining([expect.objectContaining({ label: "Desk" })]) },
    ]);
});
