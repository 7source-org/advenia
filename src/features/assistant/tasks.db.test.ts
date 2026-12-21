import { beforeEach, expect, it, vi } from "vitest";
import { assistantInstance, assistantPerson, collect, replies, call, offered } from "@test/db/assistant";
import { stream } from "@/lib/integrations/ai/client";
import {
    updateChurchAssistant,
    getConfirmation,
    createConversation,
    sendMessage,
    listTasks,
    deleteConversation,
    controlTask,
    getTask,
    runTaskStep,
} from "./service";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
beforeEach(() => vi.mocked(stream).mockReset());
const page = { page: 1, pageSize: 50 };
async function setup() {
    await assistantInstance([{ id: "main", context: 65536 }]);
    const { actor, linkId } = await assistantPerson();
    const start = async () => {
        const { id } = await createConversation(actor, linkId, { title: "Sound planning" });
        await collect(sendMessage(actor, linkId, id, { content: "List our Church ministries and schedules", background: true }));
        return id;
    };
    return { actor, linkId, start, list: async () => (await listTasks(actor, linkId, page)).data };
}
it("admits three concurrent tasks and requires a choice when deleting their conversation", async () => {
    const { actor, linkId, start, list } = await setup();
    const [first, second] = await Promise.all([start(), start(), start()]);
    await expect(start()).rejects.toMatchObject({ status: 429 });
    expect(await list()).toHaveLength(3);
    await expect(deleteConversation(actor, linkId, first)).rejects.toMatchObject({ status: 409 });
    await deleteConversation(actor, linkId, first, true);
    await deleteConversation(actor, linkId, second, false);
    expect(await list()).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ conversationId: null, title: "Sound planning", status: "running" }),
            expect.objectContaining({ conversationId: null, status: "cancelled" }),
        ]),
    );
});

it("claims each job once, pauses every 50 tools and stops permanently at 200", async () => {
    const { actor, linkId, start, list } = await setup();
    const requests = replies(Array.from({ length: 200 }, () => call("ministries")));
    await start();
    const { id } = (await list())[0]!;
    const step = (revision: number) => runTaskStep({ id, revision });
    await step(0);
    await step(0);
    expect(requests).toHaveLength(1);
    let revision = 1;
    for (let count = 1; count <= 200; count++) {
        await step(revision++);
        if (count % 50) continue;
        expect(await getTask(actor, linkId, id)).toMatchObject({ count, status: count === 200 ? "hardLimit" : "limit" });
        if (count < 200) {
            await controlTask(actor, linkId, id, { action: "resume" });
            revision++;
        }
    }
    await expect(controlTask(actor, linkId, id, { action: "resume" })).rejects.toMatchObject({ status: 409 });
}, 60000);

it("applies a stricter policy after pause and retires the proposal on cancellation", async () => {
    await assistantInstance([{ id: "main", context: 65536 }]);
    const { actor, linkId, context } = await assistantPerson();
    const conversation = await createConversation(actor, linkId, {});
    replies([call("my_assignments")]);
    await collect(sendMessage(actor, linkId, conversation.id, { content: "Show my Assignments", background: true }));
    const { id } = (await listTasks(actor, linkId, page)).data[0]!;
    await runTaskStep({ id, revision: 0 });
    await controlTask(actor, linkId, id, { action: "pause" });
    await updateChurchAssistant(context, { policies: { my_assignments: "conversation" } });
    await controlTask(actor, linkId, id, { action: "resume" });
    await runTaskStep({ id, revision: 2 });
    const paused = await getTask(actor, linkId, id);
    expect(paused.status).toBe("paused");
    const confirmation = paused.steps[0]!.confirmationId!;
    await expect(controlTask(actor, linkId, id, { action: "resume" })).rejects.toMatchObject({ status: 409 });
    await controlTask(actor, linkId, id, { action: "cancel" });
    expect(await getConfirmation(actor, linkId, confirmation)).toMatchObject({ status: "cancelled" });
});

it("checks the current monthly budget before resuming and still allows cancellation", async () => {
    await assistantInstance([{ id: "main", context: 65536 }]);
    const { actor, linkId, context } = await assistantPerson();
    const conversation = await createConversation(actor, linkId, {});
    await collect(sendMessage(actor, linkId, conversation.id, { content: "Show my Assignments", background: true }));
    const { id } = (await listTasks(actor, linkId, page)).data[0]!;
    await controlTask(actor, linkId, id, { action: "pause" });
    await updateChurchAssistant(context, { budget: { tokens: 1000, suspend: true } });
    vi.mocked(stream).mockImplementation(async function* () {
        yield "Done";
        return { tokens: 1000 };
    });
    await collect(sendMessage(actor, linkId, conversation.id, { content: "Show my Assignments" }));
    await expect(controlTask(actor, linkId, id, { action: "resume" })).rejects.toMatchObject({ code: "AI_BUDGET_SUSPENDED" });
    expect(await controlTask(actor, linkId, id, { action: "cancel" })).toMatchObject({ status: "cancelled" });
});

it("plans with the read tools alone when the model's window cannot hold them all", async () => {
    await assistantInstance([{ id: "main" }]);
    const { actor, linkId } = await assistantPerson();
    const requests = replies([call("ministries")], ["Here they are."]);
    const { id: conversationId } = await createConversation(actor, linkId, {});
    await collect(sendMessage(actor, linkId, conversationId, { content: "List our Church ministries", background: true }));
    const { id } = (await listTasks(actor, linkId, page)).data[0]!;
    for (const revision of [0, 1, 2]) await runTaskStep({ id, revision });
    expect(await getTask(actor, linkId, id)).toMatchObject({ status: "complete", count: 1, answer: "Here they are." });
    expect(offered(requests[0]!)).toContain("ministries");
    expect(offered(requests[0]!)).not.toContain("publish_month");
});
