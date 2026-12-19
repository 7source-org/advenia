import { expect, it, vi } from "vitest";
import { assistantInstance, assistantPerson, chatter, call, collect, ended, replies } from "@test/db/assistant";
import { invoke } from "@/lib/integrations/ai/client";
import {
    changeAI,
    getChurchAssistant,
    updateChurchAssistant,
    saveCategory,
    saveSource,
    indexSource,
    searchKnowledge,
    createConversation,
    sendMessage,
    deleteKnowledge,
} from "./service";
import { regularLogin, linkLogin } from "@test/db/factories";
import { resolveChurchContext } from "@/features/churches/service";
import { createUpload } from "@/features/uploads/service";
import { renderPdf } from "@/lib/pdf";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));

it("requires a verified, currently permitted embedding model to enable knowledge in one Church", async () => {
    const operator = await assistantInstance();
    const { context } = await assistantPerson();
    expect(await getChurchAssistant(context)).toMatchObject({ knowledge: false, knowledgeStatus: "modelRequired" });
    await expect(updateChurchAssistant(context, { knowledge: true })).rejects.toMatchObject({ status: 409, code: "AI_EMBEDDING_REQUIRED" });
    vi.mocked(invoke).mockResolvedValue({ vector: [1, 0] });
    await changeAI(operator, { op: "probe", id: "main", check: "embedding", acceptCharges: true });
    expect(await updateChurchAssistant(context, { knowledge: true })).toMatchObject({ knowledge: true, knowledgeStatus: "ready" });
});

async function setup() {
    const operator = await assistantInstance();
    vi.mocked(invoke).mockResolvedValue({ vector: [1, 0], tokens: 2 });
    await changeAI(operator, { op: "probe", id: "main", check: "embedding", acceptCharges: true });
    const { context } = await assistantPerson();
    await updateChurchAssistant(context, { knowledge: true });
    const category = await saveCategory(context, { title: "Meetings" });
    const source = {
        categoryId: category.id,
        title: "Minutes",
        text: "Council meeting at 7 pm",
        visibility: "administrators" as const,
        published: true,
    };
    return { context, source };
}
it("filters before ranking and excludes unpublished passages on the very next read", async () => {
    const { context, source } = await setup();
    const item = await saveSource(context, source);
    await indexSource({ id: item.id, revision: item.revision });
    const { login } = await regularLogin();
    await linkLogin(login, context.church);
    const member = await chatter(login, context.church);
    const other = await resolveChurchContext(member.actor, { id: context.church.id });
    expect(await searchKnowledge(other, "Council")).toEqual([]);
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ title: "Minutes", content: "Council meeting at 7 pm" }]);
    await saveSource(context, { ...source, published: false }, item.id);
    expect(await searchKnowledge(context, "Council")).toEqual([]);
});

it("resumes a failed embedding at the first missing chunk", async () => {
    const { context, source } = await setup();
    const item = await saveSource(context, { ...source, text: "A".repeat(12000) + "B".repeat(12000) + "C" });
    const job = { id: item.id, revision: item.revision };
    vi.mocked(invoke)
        .mockClear()
        .mockResolvedValueOnce({ vectors: Array(8).fill([1, 0]) })
        .mockRejectedValueOnce(new Error())
        .mockResolvedValueOnce({ vectors: Array(8).fill([1, 0]) });
    await expect(indexSource(job)).rejects.toThrow();
    await indexSource(job);
    expect(vi.mocked(invoke).mock.calls.map(([, , , request]) => request.check === "embedding" && request.prompt[0])).toEqual([
        "A",
        "B",
        "B",
        "C",
    ]);
});

vi.mock("@/lib/storage", () => import("@test/helpers/memory-storage"));
it("rejects binary media disguised as text and extracts a PDF with its page", async () => {
    const { context, source } = await setup();
    async function upload(bytes: Buffer) {
        const file = await createUpload(context.actor, {
            fileName: "minutes.txt",
            contentType: "text/plain",
            body: new Response(new Uint8Array(bytes)).body,
            declaredSize: bytes.length,
        });
        return saveSource(context, { ...source, text: undefined, uploadId: file.id });
    }
    await expect(upload(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).rejects.toMatchObject({ status: 400 });
    const item = await upload(await renderPdf({ content: ["Council meeting at 7 pm https://example.org"] }));
    await indexSource({ id: item.id, revision: item.revision });
    expect(await searchKnowledge(context, "Council")).toMatchObject([
        { title: "Minutes", page: 1, content: expect.stringContaining("7 pm") },
    ]);
});

it("quotes both conflicting sources without promoting embedded links, never reusing them as history", async () => {
    const { context, source } = await setup();
    const high = await saveSource(context, { ...source, priority: 100, text: "Council meeting at 6 pm https://example.org" });
    const normal = await saveSource(context, { ...source, title: "Bulletin" });
    for (const row of [high, normal]) await indexSource({ id: row.id, revision: row.revision });
    const linkId = context.link!.id;
    const conversation = await createConversation(context.actor, linkId, {});
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) =>
        request.check === "embedding" ? { vector: [1, 0] } : { text: '{"evidence":[0,1],"conflict":true}' },
    );
    const requests = replies([call("church_knowledge")], [call("church_knowledge")]);
    const ask = async () =>
        ended(await collect(sendMessage(context.actor, linkId, conversation.id, { content: "When is the Church council meeting?" })));
    const reply = await ask();
    expect(reply.content).toContain("disagree");
    expect(reply.content).toContain("6 pm");
    expect(reply.content).toContain("7 pm");
    expect(JSON.stringify(reply)).not.toContain("example.org");
    expect(reply.blocks).toMatchObject([{ type: "sources", items: [{ label: "Minutes" }, { label: "Bulletin" }] }]);
    await deleteKnowledge(context, "sources", normal.id);
    await saveSource(
        context,
        { ...source, endsAt: "2001-01-01T00:00:00.000Z", text: "Council meeting at 6 pm https://example.org" },
        high.id,
    );
    expect((await ask()).content).toContain("enough information");
    expect(JSON.stringify(requests.at(-1))).not.toContain("7 pm");
});

it("does not treat a similar passage as evidence when the source does not answer the question", async () => {
    const { context, source } = await setup();
    const item = await saveSource(context, source);
    await indexSource({ id: item.id, revision: item.revision });
    const conversation = await createConversation(context.actor, context.link!.id, {});
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) =>
        request.check === "embedding" ? { vector: [1, 0] } : { text: '{"evidence":[],"conflict":false}' },
    );
    replies([call("church_knowledge")]);
    const answer = ended(
        await collect(sendMessage(context.actor, context.link!.id, conversation.id, { content: "Who chairs the Church council?" })),
    );
    expect(answer.content).toContain("enough information");
    expect(answer.blocks).toEqual([]);
});

it("drops the complete answer if publication changes during evidence selection", async () => {
    const { context, source } = await setup();
    const row = await saveSource(context, source);
    await indexSource({ id: row.id, revision: row.revision });
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) => {
        if (request.check === "embedding") return { vector: [1, 0] };
        await saveSource(context, { ...source, published: false }, row.id);
        return { text: '{"evidence":[0],"conflict":false}' };
    });
    const conversation = await createConversation(context.actor, context.link!.id, {});
    replies([call("church_knowledge")]);
    const events = await collect(
        sendMessage(context.actor, context.link!.id, conversation.id, { content: "When is the Church council meeting?" }),
    );
    expect(JSON.stringify(events)).not.toContain("7 pm");
    expect(ended(events).content).toContain("enough information");
});
