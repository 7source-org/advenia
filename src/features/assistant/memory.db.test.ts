import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    createChurchRow,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    regularLogin,
    administeredChurch,
    ministryRow,
} from "@test/db/factories";
import {
    answers,
    assistantInstance as instance,
    assistantPerson as person,
    assistantRowCounts,
    assistantRows,
    chatter,
    collect,
    replies,
} from "@test/db/assistant";
import { deleteAccount, exportAccountData } from "@/features/account/service";
import { resolveChurchContext, updateChurch, deleteChurch } from "@/features/churches/service";
import { nameMinistryLeader, removeMinistryLeader } from "@/features/ministries/service";
import { updateMyProfile, updatePerson } from "@/features/persons/service";
import { exportPersonData, leaveChurch, removePerson, runRetention } from "@/features/privacy/service";
import { confirmRetentionWarnings } from "@test/db/privacy";
import { invoke, ProviderError } from "@/lib/integrations/ai/client";
import { db } from "@/lib/db";
import { changeAI, getChurchAssistant, updateAssistantAccess, updateChurchAssistant } from "./service";
import { createConversation, deleteConversation, listConversations, listMessages, sendMessage } from "./conversations";
import { getConfirmation } from "./confirmations";
import { summarizeConversation } from "./memory";
import { cleanupAssistantMemory } from "./lifecycle";
import { listTasks } from "./tasks";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
const page = { page: 1, pageSize: 50 };
const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day);

beforeEach(() => {
    vi.mocked(invoke).mockReset();
});
afterEach(() => vi.useRealTimers());

/** A member chatting in the Church of `church` (enabled there), with Consent given. */
async function member(church: Awaited<ReturnType<typeof person>>) {
    const login = await regularLogin();
    const link = await linkLogin(login.login, church.church);
    const { actor, linkId } = await chatter(login.login, church.church);
    return { ...login, actor, linkId, link, personId: link.personId };
}

/** Writes `count` answered turns into a conversation, a minute apart, ending `minutesAgo` before now. */
async function turns(conversationId: string, count: number, minutesAgo = 1) {
    await db.assistantMessage.createMany({
        data: Array.from({ length: count }, (_, index) => ({
            conversationId,
            role: index % 2 ? ("assistant" as const) : ("user" as const),
            content: `Turn ${index + 1}`,
            createdAt: new Date(Date.now() - (count - index + minutesAgo) * 60_000),
        })),
    });
}

/** Summaries asked of the provider answer `text`; everything else as the test setting answers. */
function summaries(text: string | ((model: string) => string | Error)) {
    answers();
    const fallback = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (endpoint, key, seconds, request, guard) => {
        if (request.check === "transcription" || !request.prompt.startsWith("Summarize"))
            return fallback(endpoint, key, seconds, request, guard);
        const answer = typeof text === "string" ? text : text(endpoint.id);
        if (answer instanceof Error) throw answer;
        return { text: answer, inputTokens: 10, outputTokens: 5 };
    });
}
const summaryCalls = () =>
    vi.mocked(invoke).mock.calls.filter(([, , , request]) => request.check !== "transcription" && request.prompt.startsWith("Summarize"));

describe("conversation summaries", () => {
    it("summarizes older turns with the economical model, falls back to the primary and reads the summary in later turns", async () => {
        const administrator = await instance([{ id: "main" }, { id: "cheap" }]);
        await changeAI(administrator, {
            op: "configure",
            routes: { conversation: { override: null, fallbacks: [] }, summary: { override: "cheap", fallbacks: [] } },
        });
        const { actor, linkId, church } = await person();
        const conversation = await createConversation(actor, linkId, {});
        await turns(conversation.id, 30);
        summaries((model) => (model === "cheap" ? "They planned the March roster with Ana." : "unused"));
        await summarizeConversation({ conversationId: conversation.id });
        expect(summaryCalls().map(([endpoint]) => endpoint.id)).toEqual(["cheap"]);
        // The newest turns are never summarized: they reach a model whole.
        const stored = await db.assistantSummary.findUniqueOrThrow({ where: { conversationId: conversation.id } });
        expect(stored.content).toBe("They planned the March roster with Ana.");
        const covered = await db.assistantMessage.count({
            where: { conversationId: conversation.id, createdAt: { lte: stored.coveredUntil } },
        });
        expect(covered).toBe(22);
        // Its cost is the Church's, as a summary.
        expect(await db.assistantUsage.count({ where: { churchId: church.id, feature: "summary" } })).toBe(1);

        const requests = replies(["Sure."]);
        await collect(sendMessage(actor, linkId, conversation.id, { content: "And April?" }));
        expect(requests[0]!.system).toContain("<memory>");
        expect(requests[0]!.system).toContain("They planned the March roster with Ana.");
        expect(requests[0]!.messages.map((m) => (m.role === "tool" ? "" : m.content))).toEqual([
            ...Array.from({ length: 8 }, (_, index) => `Turn ${23 + index}`),
            "And April?",
        ]);

        // When the economical model fails, the primary one summarizes.
        await turns(conversation.id, 26, -30);
        summaries((model) => (model === "cheap" ? new ProviderError(true) : "They also planned April."));
        vi.mocked(invoke).mockClear();
        await summarizeConversation({ conversationId: conversation.id });
        expect(summaryCalls().map(([endpoint]) => endpoint.id)).toEqual(["cheap", "main"]);
        expect((await db.assistantSummary.findUniqueOrThrow({ where: { conversationId: conversation.id } })).content).toBe(
            "They also planned April.",
        );
    });

    it("never mixes Persons or Churches, and makes no external call in local-only mode", async () => {
        const administrator = await instance();
        const central = await person();
        const other = await member(central);
        const hill = await central.another();
        const mine = await createConversation(central.actor, central.linkId, {});
        const theirs = await createConversation(other.actor, other.linkId, {});
        const elsewhere = await createConversation(central.actor, hill, {});
        await db.assistantSummary.createMany({
            data: [
                { linkId: other.linkId, conversationId: theirs.id, content: "Other person's secret", coveredUntil: new Date(), scope: {} },
                { linkId: hill, conversationId: elsewhere.id, content: "Hill Church plans", coveredUntil: new Date(), scope: {} },
            ].map((row) => ({ ...row, scope: { instance: [], administrator: false, leaderships: [] } })),
        });
        const requests = replies(["Hi."]);
        await collect(sendMessage(central.actor, central.linkId, mine.id, { content: "Hello" }));
        expect(requests[0]!.system).not.toContain("secret");
        expect(requests[0]!.system).not.toContain("Hill Church plans");

        await turns(mine.id, 30);
        await changeAI(administrator, { op: "configure", localOnly: true });
        summaries("Leaked");
        await summarizeConversation({ conversationId: mine.id });
        expect(summaryCalls()).toEqual([]);
        expect(await db.assistantSummary.count({ where: { conversationId: mine.id } })).toBe(0);
    });
});

describe("retention", () => {
    it("lets a Church only shorten the Instance's maximums, and cleans expired messages and summaries daily", async () => {
        const administrator = await instance();
        await changeAI(administrator, { op: "configure", retention: { messages: 30, summaries: 90 } });
        const central = await person();
        await expect(updateChurchAssistant(central.context, { retention: { messages: 40 } })).rejects.toMatchObject({
            status: 400,
            code: "AI_RETENTION_CEILING",
        });
        await updateChurchAssistant(central.context, { retention: { messages: 10 } });
        expect(await getChurchAssistant(central.context)).toMatchObject({
            retention: { messages: 10 },
            instanceRetention: { messages: 30, summaries: 90 },
        });

        const recent = await assistantRows({ id: central.linkId, churchId: central.church.id }, central.actor.userId, { at: ago(5) });
        const old = await assistantRows({ id: central.linkId, churchId: central.church.id }, central.actor.userId, { at: ago(11) });
        await db.assistantConversation.update({ where: { id: old.conversationId }, data: { updatedAt: ago(11) } });
        const hill = await central.another();
        const hillChurch = await db.link.findUniqueOrThrow({ where: { id: hill }, select: { churchId: true } });
        const kept = await assistantRows({ id: hill, churchId: hillChurch.churchId }, central.actor.userId, { at: ago(20) });
        const expired = await assistantRows({ id: hill, churchId: hillChurch.churchId }, central.actor.userId, { at: ago(95) });
        await db.assistantConversation.update({ where: { id: expired.conversationId }, data: { updatedAt: ago(95) } });
        const usage = await db.assistantUsage.count();
        const audits = await db.auditLog.count();

        await cleanupAssistantMemory();
        const messages = async (conversationId: string) => db.assistantMessage.count({ where: { conversationId } });
        const summary = async (conversationId: string) => db.assistantSummary.count({ where: { conversationId } });
        expect([await messages(recent.conversationId), await summary(recent.conversationId)]).toEqual([2, 1]);
        // Central keeps messages 10 days: the 11-day-old ones go, their summary (under 90 days) stays.
        expect([await messages(old.conversationId), await summary(old.conversationId)]).toEqual([0, 1]);
        // Hill follows the Instance: 30 days of messages, 90 of summaries; a conversation left with neither goes.
        expect([await messages(kept.conversationId), await summary(kept.conversationId)]).toEqual([2, 1]);
        expect(await db.assistantConversation.count({ where: { id: expired.conversationId } })).toBe(0);
        // Its task stays the Person's to manage, without its conversation.
        expect(await db.assistantTask.findUniqueOrThrow({ where: { id: expired.taskId }, select: { conversationId: true } })).toEqual({
            conversationId: null,
        });
        expect(await db.assistantUsage.count()).toBe(usage);
        expect(await db.auditLog.count()).toBe(audits);
    });
});

describe("lifecycle", () => {
    it("blocks a deactivated Link's memory and stops its work, and reactivation restores only unexpired history", async () => {
        await instance();
        const central = await person();
        const { actor, linkId, personId } = await member(central);
        const rows = await assistantRows({ id: linkId, churchId: central.church.id }, actor.userId, { at: ago(31) });
        await db.assistantConversation.update({
            where: { id: rows.conversationId },
            data: { summary: { update: { updatedAt: ago(40) } } },
        });
        await db.assistantMessage.create({
            data: { conversationId: rows.conversationId, role: "user", content: "Still here", createdAt: ago(2) },
        });

        await updatePerson(central.context, personId, { active: false });
        await expect(listConversations(actor, linkId, page)).rejects.toMatchObject({ status: 403, code: "AI_NOT_ELIGIBLE" });
        expect(await db.assistantTask.findUniqueOrThrow({ where: { id: rows.taskId }, select: { status: true } })).toEqual({
            status: "cancelled",
        });
        expect(
            await db.assistantConfirmation.findUniqueOrThrow({
                where: { id: rows.confirmation.id },
                select: { status: true, reason: true },
            }),
        ).toEqual({ status: "invalidated", reason: "access" });
        // Retention keeps running while the Link is closed.
        await cleanupAssistantMemory();

        await updatePerson(central.context, personId, { active: true });
        const requests = replies(["Welcome back."]);
        await collect(sendMessage(actor, linkId, rows.conversationId, { content: "Hi again" }));
        expect((await listMessages(actor, linkId, rows.conversationId, page)).data.map((m) => m.content)).toEqual([
            "Welcome back.",
            "Hi again",
            "Still here",
        ]);
        expect(requests[0]!.system).toContain("They planned the Sabbath roster.");
        // Nothing cancelled restarts, nothing invalidated comes back.
        expect((await listTasks(actor, linkId, page)).data.map((task) => task.status)).toEqual(["cancelled"]);
        expect(await getConfirmation(actor, linkId, rows.confirmation.id)).toMatchObject({ status: "invalidated" });
    });

    it("stops the assistant for Links awaiting Consent when the Church requires it again", async () => {
        await instance();
        const central = await person();
        const { actor, linkId } = await member(central);
        const rows = await assistantRows({ id: linkId, churchId: central.church.id }, actor.userId);
        await updateChurch(central.actor, central.church.id, { requireConsent: false });
        await db.link.update({ where: { id: linkId }, data: { consentState: "pending" } });
        await updateChurch(central.actor, central.church.id, { requireConsent: true });
        expect(await db.assistantTask.findUniqueOrThrow({ where: { id: rows.taskId }, select: { status: true } })).toEqual({
            status: "cancelled",
        });
        expect(await db.assistantConfirmation.findUniqueOrThrow({ where: { id: rows.confirmation.id }, select: { status: true } })).toEqual(
            {
                status: "invalidated",
            },
        );
    });

    it("withdraws a minor's authorization when their Guardian changes", async () => {
        await instance();
        const central = await person();
        const { actor, linkId, personId } = await member(central);
        await db.link.update({
            where: { id: linkId },
            data: { guardianName: "Maria", guardianEmail: "maria@example.org", assistantAcceptedAt: new Date() },
        });
        const rows = await assistantRows({ id: linkId, churchId: central.church.id }, actor.userId);
        await updatePerson(central.context, personId, { guardian: { name: "José", email: "jose@example.org", phone: null } });
        expect(await db.link.findUniqueOrThrow({ where: { id: linkId }, select: { assistantAcceptedAt: true } })).toEqual({
            assistantAcceptedAt: null,
        });
        expect(await db.assistantTask.findUniqueOrThrow({ where: { id: rows.taskId }, select: { status: true } })).toEqual({
            status: "cancelled",
        });
        expect(await db.assistantConfirmation.findUniqueOrThrow({ where: { id: rows.confirmation.id }, select: { status: true } })).toEqual(
            {
                status: "invalidated",
            },
        );
    });

    it("erases memory and cancels every task when acceptance is revoked, while voluntary deletion offers to keep tasks", async () => {
        await instance();
        const central = await person();
        const hill = await central.another();
        const hillChurch = await db.link.findUniqueOrThrow({ where: { id: hill }, select: { churchId: true } });
        const here = await assistantRows({ id: central.linkId, churchId: central.church.id }, central.actor.userId);
        const there = await assistantRows({ id: hill, churchId: hillChurch.churchId }, central.actor.userId);
        await updateAssistantAccess(central.actor, central.linkId, { preferences: "Short answers" });

        // Deleting a conversation asks about its running task, and may keep it.
        await expect(deleteConversation(central.actor, central.linkId, here.conversationId)).rejects.toMatchObject({
            status: 409,
            code: "AI_TASK_CHOICE",
        });
        await deleteConversation(central.actor, central.linkId, here.conversationId, true);
        expect((await listTasks(central.actor, central.linkId, page)).data.map((task) => task.status)).toEqual(["running"]);
        await assistantRows({ id: central.linkId, churchId: central.church.id }, central.actor.userId);

        await updateAssistantAccess(central.actor, central.linkId, { accepted: false });
        expect(await assistantRowCounts(central.linkId)).toMatchObject({ conversations: 0, messages: 0, summaries: 0 });
        const tasks = await db.assistantTask.findMany({
            where: { linkId: central.linkId },
            select: { status: true, request: true, title: true },
        });
        expect(tasks).toEqual([
            { status: "cancelled", request: "", title: "" },
            { status: "cancelled", request: "", title: "" },
        ]);
        expect(await db.assistantConfirmation.count({ where: { linkId: central.linkId, status: "pending" } })).toBe(0);
        expect(
            await db.link.findUniqueOrThrow({ where: { id: central.linkId }, select: { assistantPreferences: true, consentState: true } }),
        ).toEqual({ assistantPreferences: null, consentState: "given" });
        // The other Church's Link is untouched.
        expect(await assistantRowCounts(hill)).toEqual({ conversations: 1, messages: 2, summaries: 1, tasks: 1, confirmations: 1 });
        expect(await db.assistantTask.findUniqueOrThrow({ where: { id: there.taskId }, select: { status: true } })).toEqual({
            status: "running",
        });
    });

    it("lets the Person clear their memory: summaries and preferences, never a Guardian", async () => {
        await instance();
        const central = await person();
        const rows = await assistantRows({ id: central.linkId, churchId: central.church.id }, central.actor.userId);
        const access = await updateAssistantAccess(central.actor, central.linkId, { preferences: "Short answers" });
        const cleared = await updateAssistantAccess(central.actor, central.linkId, { clearMemory: true }, new Date(access.updatedAt));
        expect(cleared.preferences).toBeNull();
        expect(await assistantRowCounts(central.linkId)).toMatchObject({ conversations: 1, messages: 2, summaries: 0 });
        expect(await db.assistantConversation.count({ where: { id: rows.conversationId } })).toBe(1);
    });

    describe("Removal", () => {
        async function removed(link: { id: string; churchId: string }) {
            const usage = await db.assistantUsage.count({ where: { churchId: link.churchId } });
            return async () => {
                expect(await assistantRowCounts(link.id)).toEqual({
                    conversations: 0,
                    messages: 0,
                    summaries: 0,
                    tasks: 0,
                    confirmations: 0,
                });
                // Aggregate usage stays in the Church's totals.
                expect(await db.assistantUsage.count({ where: { churchId: link.churchId } })).toBe(usage);
            };
        }

        it("by an administrator, by leaving, by login deletion and with the Church erase Link-scoped assistant rows", async () => {
            await instance();
            const central = await person();
            const first = await member(central);
            await assistantRows({ id: first.linkId, churchId: central.church.id }, first.actor.userId);
            let check = await removed({ id: first.linkId, churchId: central.church.id });
            const user = await db.user.findUniqueOrThrow({ where: { id: first.actor.userId }, select: { name: true } });
            await removePerson(central.context, first.personId, { confirmation: user.name });
            await check();

            const second = await member(central);
            await assistantRows({ id: second.linkId, churchId: central.church.id }, second.actor.userId);
            check = await removed({ id: second.linkId, churchId: central.church.id });
            await leaveChurch(second.actor, central.church.id, { confirmation: central.church.name });
            await check();

            const third = await member(central);
            await assistantRows({ id: third.linkId, churchId: central.church.id }, third.actor.userId);
            check = await removed({ id: third.linkId, churchId: central.church.id });
            const thirdUser = await db.user.findUniqueOrThrow({ where: { id: third.actor.userId }, select: { email: true } });
            await deleteAccount(third.actor, { confirmEmail: thirdUser.email });
            await check();

            const doomed = await administeredChurch();
            await linkLogin({ id: central.actor.userId }, doomed.church);
            const doomedLink = await db.link.findFirstOrThrow({
                where: { churchId: doomed.church.id, person: { userId: central.actor.userId } },
            });
            await assistantRows({ id: doomedLink.id, churchId: doomed.church.id }, central.actor.userId);
            const before = await db.assistantConversation.count();
            const { actor: administrator } = await instanceAdministrator();
            await deleteChurch(administrator, doomed.church.id, { name: doomed.church.name });
            expect(await assistantRowCounts(doomedLink.id)).toEqual({
                conversations: 0,
                messages: 0,
                summaries: 0,
                tasks: 0,
                confirmations: 0,
            });
            expect(await db.assistantConversation.count()).toBe(before - 1);
        });

        it("by retention erases an inactive Link's assistant rows", async () => {
            const church = await createChurchRow();
            const { link } = await personWithoutLogin(church, { active: false, phone: "+5511987654321" });
            await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2023-01-01T12:00:00Z") } });
            // The retention warning goes to the Church's administrators first.
            const administrator = await regularLogin();
            await linkLogin(administrator.login, church, { churchAdministrator: true });
            await assistantRows({ id: link.id, churchId: church.id }, administrator.actor.userId);
            const check = await removed({ id: link.id, churchId: church.id });
            vi.useFakeTimers({ toFake: ["Date"] });
            vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
            await runRetention();
            await confirmRetentionWarnings();
            vi.setSystemTime(new Date("2026-01-31T12:00:00Z"));
            await runRetention();
            await confirmRetentionWarnings();
            await check();
            expect(await db.link.count({ where: { id: link.id } })).toBe(0);
        });
    });

    it("hides what a former Ministry leader read, from the history and from every later context", async () => {
        await instance();
        const central = await person();
        const { actor, linkId, personId } = await member(central);
        const sound = await ministryRow(central.church, "Sound");
        await nameMinistryLeader(central.context, sound.id, { personId });
        const leadership = await db.ministryLeader.findFirstOrThrow({ where: { linkId }, select: { id: true } });
        const rows = await assistantRows({ id: linkId, churchId: central.church.id }, actor.userId, {
            at: ago(1),
            leaderships: [leadership.id],
        });
        await db.assistantMessage.updateMany({
            where: { conversationId: rows.conversationId, role: "assistant" },
            data: {
                content: "Sound notes: Ana is moving away.",
                scope: { instance: [], administrator: false, leaderships: [leadership.id] },
            },
        });
        await db.assistantMessage.createMany({
            data: [
                { conversationId: rows.conversationId, role: "user", content: "My Assignments?", createdAt: ago(0.5) },
                {
                    conversationId: rows.conversationId,
                    role: "assistant",
                    content: "You serve on Sabbath.",
                    scope: { instance: [], administrator: false, leaderships: [] },
                    createdAt: new Date(+ago(0.5) + 1),
                },
            ],
        });
        await db.assistantSummary.update({ where: { conversationId: rows.conversationId }, data: { coveredUntil: ago(2) } });

        // A reply without tools that repeats what the leadership read is restricted like it.
        replies(["As noted, Ana is moving away."]);
        await collect(sendMessage(actor, linkId, rows.conversationId, { content: "Remind me?" }));

        await removeMinistryLeader(central.context, sound.id, personId);
        const requests = replies(["Fine."]);
        await collect(sendMessage(actor, linkId, rows.conversationId, { content: "Anything else?" }));
        const read = JSON.stringify(requests[0]);
        expect(read).not.toContain("Ana is moving away");
        expect(read).not.toContain("They planned the Sabbath roster.");
        expect(read).not.toContain("Remind me?");
        expect(read).toContain("You serve on Sabbath.");
        const history = (await listMessages(actor, linkId, rows.conversationId, page)).data;
        expect(history.map((m) => [m.content, m.restricted])).toEqual([
            ["Fine.", false],
            ["Anything else?", false],
            ["", true],
            ["Remind me?", false],
            ["You serve on Sabbath.", false],
            ["My Assignments?", false],
            ["", true],
            ["Who plays on Sabbath?", false],
        ]);
        // A task read with the leadership stops at its next step and hides its history.
        expect((await listTasks(actor, linkId, page)).data[0]).toMatchObject({ title: "", request: "" });
    });

    it("keeps conversations and tasks when the phone changes, and asks WhatsApp approvals afresh under their deadline", async () => {
        await instance();
        const central = await person();
        const { actor, linkId } = await member(central);
        const whatsapp = await assistantRows({ id: linkId, churchId: central.church.id }, actor.userId, { channel: "whatsapp" });
        const web = await assistantRows({ id: linkId, churchId: central.church.id }, actor.userId);
        await updateMyProfile(actor, { phone: "+5511912345678", birthDate: null });
        const old = await db.assistantConfirmation.findUniqueOrThrow({ where: { id: whatsapp.confirmation.id } });
        expect(old).toMatchObject({ status: "invalidated", reason: "phone" });
        const fresh = await db.assistantConfirmation.findUniqueOrThrow({ where: { id: old.replacedById! } });
        expect(fresh).toMatchObject({
            status: "pending",
            expiresAt: whatsapp.confirmation.expiresAt,
            createdAt: whatsapp.confirmation.createdAt,
        });
        expect(await db.assistantConfirmation.findUniqueOrThrow({ where: { id: web.confirmation.id }, select: { status: true } })).toEqual({
            status: "pending",
        });
        expect(await assistantRowCounts(linkId)).toMatchObject({ conversations: 2, messages: 4, summaries: 2, tasks: 2 });
        expect(await db.assistantTask.count({ where: { linkId, status: "running" } })).toBe(2);
    });

    it("exports acceptance and preferences in the Church data block, never a conversation", async () => {
        await instance();
        const central = await person();
        const { actor, linkId, personId } = await member(central);
        await updateAssistantAccess(actor, linkId, { preferences: "Call me Bia" });
        await assistantRows({ id: linkId, churchId: central.church.id }, actor.userId);
        const block = await exportPersonData(central.context, personId);
        expect(block.assistant).toMatchObject({ preferences: "Call me Bia", optOut: false, acceptedAt: expect.any(Date) });
        const own = await exportAccountData(actor);
        const exported = JSON.stringify([block, own]);
        expect(exported).not.toContain("Who plays on Sabbath?");
        expect(exported).not.toContain("Ana plays the piano.");
        expect(exported).not.toContain("They planned the Sabbath roster.");
        expect(exported).not.toContain("Draft the March roster");
        expect(JSON.stringify(own)).toContain("Call me Bia");
        expect(Object.keys(own)).not.toContain("assistant");
        const context = await resolveChurchContext(central.actor, { id: central.church.id });
        expect(JSON.stringify(await exportPersonData(context, personId))).not.toContain("Sabbath roster");
    });
});
