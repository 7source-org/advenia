import { expect, it, vi } from "vitest";
import { assistantInstance, assistantPerson, chatter, call, collect, ended, replies } from "@test/db/assistant";
import { invoke } from "@/lib/integrations/ai/client";
import {
    changeAI,
    getChurchAssistant,
    updateChurchAssistant,
    saveCategory,
    saveSource,
    getSource,
    indexSource,
    searchKnowledge,
    createConversation,
    sendMessage,
    deleteKnowledge,
    patchSource,
    previewKnowledge,
} from "./service";
import { permittedStamps } from "./knowledge-access";
import { db } from "@/lib/db";
import { regularLogin, linkLogin, queuedJobs } from "@test/db/factories";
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

async function setup(models?: Parameters<typeof assistantInstance>[0]) {
    const operator = await assistantInstance(models);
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

/** Embeddings for any request: one vector per input of a batch. */
const embedded = (request: { check: string; batch?: string[] }) =>
    request.batch ? { vectors: request.batch.map(() => [1, 0]) } : { vector: [1, 0] };

it("replaces a reply that states Church facts without consulting the sources, and keeps a general one", async () => {
    const { context, source } = await setup();
    const item = await saveSource(context, source);
    await indexSource({ id: item.id, revision: item.revision });
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) => {
        if (request.check === "embedding") return embedded(request);
        const prompt = "prompt" in request ? request.prompt : "";
        if (prompt.includes("<draft>")) return { text: prompt.includes("9 pm") ? "LOCAL" : "GENERAL" };
        return { text: '{"evidence":[0],"conflict":false}' };
    });
    const conversation = await createConversation(context.actor, context.link!.id, {});
    replies(["The council meets on Fridays at 9 pm."], ["Hello! How can I help?"]);
    const ask = async (content: string) => collect(sendMessage(context.actor, context.link!.id, conversation.id, { content }));
    const invented = await ask("When is the Church council meeting?");
    expect(JSON.stringify(invented)).not.toContain("9 pm");
    expect(ended(invented).content).toContain("Council meeting at 7 pm");
    expect(ended(invented).blocks).toMatchObject([{ type: "sources", items: [{ label: "Minutes" }] }]);
    expect(ended(await ask("Hi")).content).toBe("Hello! How can I help?");
});

it("keeps a contradicting normal-priority source among many matching passages of a high-priority one", async () => {
    const { context, source } = await setup();
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) => (request.check === "embedding" ? embedded(request) : {}));
    const paragraph = "Council meeting at 6 pm in the main hall. ".repeat(36);
    const high = await saveSource(context, { ...source, priority: 100, text: Array(10).fill(paragraph).join("\n") });
    const normal = await saveSource(context, { ...source, title: "Bulletin" });
    for (const row of [high, normal]) await indexSource({ id: row.id, revision: row.revision });
    const rows = await searchKnowledge(context, "When is the council meeting?");
    expect(rows.filter((row) => row.id === high.id).length).toBeLessThanOrEqual(2);
    expect(rows.map((row) => row.id)).toContain(normal.id);
    // Priority orders what is shown, never what is chosen.
    expect(rows[0]!.id).toBe(high.id);
});

it("cites an uploaded file by its file name and page, never a link written in it", async () => {
    const { context, source } = await setup();
    const bytes = await renderPdf({ content: ["Council meeting at 7 pm, see https://example.org or www.example.net"] });
    const file = await createUpload(context.actor, {
        fileName: "Notes.pdf",
        contentType: "application/pdf",
        body: new Response(new Uint8Array(bytes)).body,
        declaredSize: bytes.length,
    });
    const item = await saveSource(context, { ...source, title: "Notes.pdf", text: undefined, uploadId: file.id });
    expect(item).toMatchObject({ file: true });
    expect(item).not.toHaveProperty("fileKey");
    await indexSource({ id: item.id, revision: item.revision });
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) =>
        request.check === "embedding" ? embedded(request) : { text: '{"evidence":[0],"conflict":false}' },
    );
    const answer = await previewKnowledge(context, { question: "When is the council meeting?", drafts: false }, "en");
    expect(answer.content).toContain("Notes.pdf — Council meeting at 7 pm");
    expect(answer.blocks).toEqual([{ type: "sources", title: expect.any(String), items: [{ label: "Notes.pdf", detail: "Page 1" }] }]);
    expect(JSON.stringify(answer)).not.toMatch(/example\.(org|net)|https?:/);
});

it("queues the sources left pending while knowledge was off when a Church turns it back on", async () => {
    const { context, source } = await setup();
    const item = await saveSource(context, source);
    await updateChurchAssistant(context, { knowledge: false });
    await indexSource({ id: item.id, revision: item.revision });
    expect(await searchKnowledge(context, "Council")).toEqual([]);
    const before = (await queuedJobs("assistant.index")).filter((job) => job.id === item.id).length;
    await updateChurchAssistant(context, { knowledge: true });
    const after = await queuedJobs("assistant.index");
    expect(after.filter((job) => job.id === item.id).length).toBe(before + 1);
    expect(after.at(-1)).toEqual({ id: item.id, revision: item.revision });
});

it("saves a source read before it was indexed, whether indexing worked or failed", async () => {
    const { context, source } = await setup();
    const indexed = await saveSource(context, source);
    await indexSource({ id: indexed.id, revision: indexed.revision });
    expect(await patchSource(context, indexed.id, { title: "Council minutes" }, indexed.updatedAt)).toMatchObject({
        title: "Council minutes",
        status: "ready",
    });
    const failing = await saveSource(context, { ...source, title: "Bulletin" });
    vi.mocked(invoke).mockRejectedValueOnce(new Error());
    await expect(indexSource({ id: failing.id, revision: failing.revision })).rejects.toThrow();
    expect(await getSource(context, failing.id)).toMatchObject({ status: "failed", updatedAt: failing.updatedAt });
    expect(await saveSource(context, { ...source, title: "Weekly bulletin" }, failing.id, failing.updatedAt)).toMatchObject({
        title: "Weekly bulletin",
        status: "pending",
    });
});

it("refuses an edit written over another person's, of a source or of a category", async () => {
    const { context, source } = await setup();
    const item = await saveSource(context, source);
    await patchSource(context, item.id, { title: "Council minutes" }, item.updatedAt);
    await indexSource({ id: item.id, revision: item.revision });
    await expect(patchSource(context, item.id, { title: "Old minutes" }, item.updatedAt)).rejects.toMatchObject({ status: 412 });
    expect(await getSource(context, item.id)).toMatchObject({ title: "Council minutes", status: "ready" });
    const category = await saveCategory(context, { title: "Bulletins" });
    await saveCategory(context, { title: "Weekly bulletins" }, category.id, category.updatedAt);
    await expect(saveCategory(context, { title: "Notices" }, category.id, category.updatedAt)).rejects.toMatchObject({ status: 412 });
});

it("indexes the newest text when a source is saved while it is indexed", async () => {
    const { context, source } = await setup();
    const item = await saveSource(context, source);
    let saved: typeof item | undefined;
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) => {
        saved ??= await saveSource(context, { ...source, text: "Council meeting at 8 pm" }, item.id, item.updatedAt);
        return embedded(request);
    });
    await indexSource({ id: item.id, revision: item.revision });
    expect(await getSource(context, item.id)).toMatchObject({ status: "pending", text: "Council meeting at 8 pm" });
    expect(await queuedJobs("assistant.index")).toContainEqual({ id: item.id, revision: saved!.revision });
    await indexSource({ id: item.id, revision: saved!.revision });
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ content: "Council meeting at 8 pm" }]);
});

it("withdraws the evidence of an answer when its source is edited, hidden, unpublished or deleted, not when it is indexed", async () => {
    const { context, source } = await setup();
    const stamps = () => permittedStamps(db, context.church.id, { linkId: context.link!.id });
    const changes = {
        edited: (id: string) => patchSource(context, id, { title: "Council minutes" }),
        hidden: (id: string) => patchSource(context, id, { visibility: "persons", targets: [context.link!.personId] }),
        unpublished: (id: string) => patchSource(context, id, { published: false }),
        deleted: (id: string) => deleteKnowledge(context, "sources", id),
    };
    for (const [change, apply] of Object.entries(changes)) {
        const item = await saveSource(context, source);
        await indexSource({ id: item.id, revision: item.revision });
        const [stamp] = await stamps();
        await indexSource({ id: item.id, revision: item.revision });
        expect(await stamps()).toEqual([stamp]);
        await apply(item.id);
        expect(await stamps()).not.toContain(stamp);
        if (change !== "deleted") await deleteKnowledge(context, "sources", item.id);
    }
});

it("cuts retrieved passages to the answering model's window with an explicit marker", async () => {
    const { context, source } = await setup([{ id: "main", context: 2048, checks: ["embedding"] }]);
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) => (request.check === "embedding" ? embedded(request) : {}));
    const text = "Council meeting notes and decisions of the board. ".repeat(60);
    for (const title of ["One", "Two", "Three", "Four"]) {
        const row = await saveSource(context, { ...source, title, text });
        await indexSource({ id: row.id, revision: row.revision });
    }
    const prompts: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) => {
        if (request.check === "embedding") return embedded(request);
        if ("prompt" in request) prompts.push(request.prompt);
        return { text: '{"evidence":[],"conflict":false}' };
    });
    await previewKnowledge(context, { question: "What did the council decide?", drafts: true }, "en");
    expect(prompts).toHaveLength(1);
    expect(prompts[0]!.length / 4).toBeLessThan(2048 - 256);
    expect(prompts[0]).toContain("…truncated");
});
