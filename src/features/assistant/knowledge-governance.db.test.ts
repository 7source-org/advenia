import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { assistantInstance, assistantPerson } from "@test/db/assistant";
import { invoke } from "@/lib/integrations/ai/client";
import {
    changeAI,
    updateChurchAssistant,
    saveCategory,
    saveSource,
    patchSource,
    indexSource,
    searchKnowledge,
    deleteKnowledge,
    previewKnowledge,
    saveDelegate,
    knowledgeEditor,
    approveSource,
    knowledgeHistory,
    refreshSource,
    fetchSource,
    getSource,
    knowledgeIndexStatus,
    rebuildKnowledgeIndex,
    getChurchAssistant,
} from "./service";
import { churchUsageReport } from "./usage-reports";
import { regularLogin, linkLogin, queuedJobs, actorFor, personWithoutLogin, deactivateLink, ministryRow } from "@test/db/factories";
import { resolveChurchContext } from "@/features/churches/service";
import { createUpload } from "@/features/uploads/service";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { sourceInput } from "./schemas";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
vi.mock("@/lib/storage", () => import("@test/helpers/memory-storage"));

/** Embeddings for any request: one vector per input of a batch. */
const embedded = (request: { check: string; batch?: string[] }) =>
    request.batch ? { vectors: request.batch.map(() => [1, 0]) } : { vector: [1, 0], tokens: 10 };

// A local web site: each test sets what its paths answer.
let site: Server;
let origin = "";
let pages: Record<string, (response: import("node:http").ServerResponse) => void> = {};
beforeAll(async () => {
    site = createServer((request, response) => {
        const page = pages[request.url ?? ""];
        if (page) page(response);
        else response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    Object.assign(env, { ASSISTANT_WEB_ALLOW_LOCAL_ORIGINS: [origin] });
});
afterAll(() => new Promise<void>((resolve) => site.close(() => resolve())));
beforeEach(() => {
    pages = {};
});
const html = (body: string) => (response: import("node:http").ServerResponse) =>
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<html><body>${body}</body></html>`);

async function setup(...instance: Parameters<typeof assistantInstance>) {
    const operator = await assistantInstance(...instance);
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) => embedded(request));
    await changeAI(operator, { op: "probe", id: "main", check: "embedding", acceptCharges: true });
    const person = await assistantPerson();
    const { context } = person;
    await updateChurchAssistant(context, { knowledge: true });
    const category = await saveCategory(context, { title: "Meetings" });
    const source = {
        categoryId: category.id,
        title: "Minutes",
        text: "Council meeting at 7 pm",
        visibility: "church" as const,
        published: true,
    };
    return { operator, context, category, source };
}
const index = (row: { id: string; revision: number }) => indexSource({ id: row.id, revision: row.revision });

async function delegate(context: Awaited<ReturnType<typeof setup>>["context"], categoryId: string, mode: "direct" | "approval") {
    const { login } = await regularLogin();
    const link = await linkLogin(login, context.church);
    const member = await resolveChurchContext(actorFor(login), { id: context.church.id });
    await saveDelegate(context, { categoryId, personId: link.personId, mode });
    return member;
}

it("keeps the previous snapshot answering when a refresh redirects to a private address or grows past 5 MB", async () => {
    const { context, source } = await setup();
    pages["/notices"] = html("<h1>Notices</h1><p>Council meeting at 8 pm</p><script>secret()</script>");
    const { text, ...rest } = source;
    void text;
    const page = await saveSource(context, { ...rest, title: "Notices page", url: origin + "/notices" });
    expect(page).toMatchObject({ status: "pending", url: origin + "/notices", refreshMinutes: 1440 });
    await fetchSource({ id: page.id });
    const fetched = await db.knowledgeSource.findUniqueOrThrow({ where: { id: page.id }, select: { revision: true, text: true } });
    expect(fetched.text).toContain("Council meeting at 8 pm");
    expect(fetched.text).not.toContain("secret");
    await index({ id: page.id, revision: fetched.revision });
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ title: "Notices page", content: expect.stringContaining("8 pm") }]);

    pages["/notices"] = (response) => response.writeHead(302, { location: "http://127.0.0.1/" }).end();
    await fetchSource({ id: page.id });
    let row = await db.knowledgeSource.findUniqueOrThrow({ where: { id: page.id }, select: { fetchError: true, status: true } });
    expect(row).toEqual({ fetchError: "blocked", status: "ready" });
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ content: expect.stringContaining("8 pm") }]);

    pages["/notices"] = (response) => response.writeHead(200, { "content-type": "text/html" }).end("x".repeat(8 * 1024 * 1024));
    await fetchSource({ id: page.id });
    row = await db.knowledgeSource.findUniqueOrThrow({ where: { id: page.id }, select: { fetchError: true, status: true } });
    expect(row).toEqual({ fetchError: "size", status: "ready" });
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ content: expect.stringContaining("8 pm") }]);
});

it("links a configured web page in a citation, never an uploaded PDF cited beside it", async () => {
    const { context, source } = await setup();
    pages["/agenda"] = html("<h2>Agenda</h2><p>Council meeting at 7 pm in the hall</p>");
    const { text, ...rest } = source;
    void text;
    const page = await saveSource(context, { ...rest, title: "Agenda page", url: origin + "/agenda" });
    await fetchSource({ id: page.id });
    await index({ id: page.id, revision: (await db.knowledgeSource.findUniqueOrThrow({ where: { id: page.id } })).revision });
    const { renderPdf } = await import("@/lib/pdf");
    const bytes = await renderPdf({ content: ["Council meeting at 7 pm, see https://example.org"] });
    const file = await createUpload(context.actor, {
        fileName: "Notes.pdf",
        contentType: "application/pdf",
        body: new Response(new Uint8Array(bytes)).body,
        declaredSize: bytes.length,
    });
    const pdf = await saveSource(context, { ...rest, title: "Notes.pdf", uploadId: file.id });
    await index(pdf);
    vi.mocked(invoke).mockImplementation(async (_m, _k, _s, request) =>
        request.check === "embedding" ? embedded(request) : { text: '{"evidence":[0,1],"conflict":false}' },
    );
    const answer = await previewKnowledge(context, { question: "When is the council meeting?", drafts: false }, "en");
    const items = (answer.blocks[0] as { items: { label: string; detail?: string; url?: string }[] }).items;
    expect(items).toEqual(
        expect.arrayContaining([
            { label: "Agenda page", detail: "Agenda", url: origin + "/agenda" },
            { label: "Notes.pdf", detail: "Page 1" },
        ]),
    );
    expect(JSON.stringify(answer)).not.toContain("example.org");
});

it("refreshes an unchanged page without any embedding call and refuses an interval under an hour", async () => {
    const { context, source } = await setup();
    pages["/same"] = html("<p>Council meeting at 7 pm</p>");
    const { text, ...rest } = source;
    void text;
    expect(sourceInput.safeParse({ ...rest, url: origin + "/same", refreshMinutes: 30 }).success).toBe(false);
    const page = await saveSource(context, { ...rest, title: "Same", url: origin + "/same", refreshMinutes: 60 });
    await fetchSource({ id: page.id });
    const first = await db.knowledgeSource.findUniqueOrThrow({ where: { id: page.id } });
    await index(first);
    vi.mocked(invoke).mockClear();
    await fetchSource({ id: page.id });
    expect(vi.mocked(invoke)).not.toHaveBeenCalled();
    const second = await db.knowledgeSource.findUniqueOrThrow({ where: { id: page.id } });
    expect(second).toMatchObject({ revision: first.revision, status: "ready", fetchError: null });
    expect(second.checkedAt!.getTime()).toBeGreaterThan(first.checkedAt!.getTime());
    // With the Church's knowledge off, a page is never read: neither on request nor by a queued job.
    await updateChurchAssistant(context, { knowledge: false });
    await expect(refreshSource(context, page.id)).rejects.toMatchObject({ status: 409, code: "AI_EMBEDDING_REQUIRED" });
    let reads = 0;
    pages["/same"] = (response) => {
        reads++;
        html("<p>Council meeting at 7 pm</p>")(response);
    };
    await fetchSource({ id: page.id });
    expect(reads).toBe(0);
    expect((await db.knowledgeSource.findUniqueOrThrow({ where: { id: page.id } })).checkedAt).toEqual(second.checkedAt);
});

it("saves a web page read before the server checked it, and refuses the save once a refresh changed its text", async () => {
    const { context, source } = await setup();
    const { text, ...rest } = source;
    void text;
    pages["/hours"] = html("<p>Council meeting at 7 pm</p>");
    const web = { ...rest, title: "Hours", url: origin + "/hours" };
    // The first read fills a page nobody has read yet, and indexing follows it.
    const created = await saveSource(context, web);
    await fetchSource({ id: created.id });
    await index(created);
    let page = await patchSource(context, created.id, { title: "Opening hours" }, created.updatedAt);
    expect(page).toMatchObject({ title: "Opening hours", status: "ready", text: "Council meeting at 7 pm" });

    // A check that finds the same text, and one that fails.
    await fetchSource({ id: page.id });
    page = await patchSource(context, page.id, { title: "Hours" }, page.updatedAt);
    pages["/hours"] = (response) => response.writeHead(500).end();
    await fetchSource({ id: page.id });
    expect(await getSource(context, page.id)).toMatchObject({ fetchError: "unreachable", status: "ready" });
    page = await patchSource(context, page.id, { title: "Office hours" }, page.updatedAt);

    // The same text again after a failed index is queued again without a new version.
    pages["/hours"] = html("<p>Council meeting at 7 pm</p>");
    await db.knowledgeSource.update({ where: { id: page.id }, data: { status: "failed", updatedAt: page.updatedAt } });
    await fetchSource({ id: page.id });
    expect(await getSource(context, page.id)).toMatchObject({ status: "pending", updatedAt: page.updatedAt });
    expect((await queuedJobs("assistant.index")).at(-1)).toEqual({ id: page.id, revision: page.revision });
    await index(page);

    pages["/hours"] = html("<p>Council meeting at 8 pm</p>");
    await fetchSource({ id: page.id });
    await expect(saveSource(context, { ...source, title: "Typed" }, page.id, page.updatedAt)).rejects.toMatchObject({ status: 412 });
    expect(await getSource(context, page.id)).toMatchObject({ text: "Council meeting at 8 pm", revision: page.revision + 1 });
});

it("never writes an older snapshot over the text a page's first read brings while it is saved", async () => {
    const { context, source } = await setup();
    const { text, ...rest } = source;
    void text;
    pages["/first"] = html("<p>Council meeting at 7 pm</p>");
    const page = await saveSource(context, { ...rest, title: "First", url: origin + "/first" });
    // The save has read the source, and waits for its row while the first read commits.
    const saving = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "knowledgeSource" WHERE id = ${page.id} FOR UPDATE`;
        const save = patchSource(context, page.id, { title: "First page" }, page.updatedAt);
        await vi.waitFor(
            async () => {
                const [waiting] = await db.$queryRaw<{ count: number }[]>`
                    SELECT count(*)::int AS count FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'UPDATE%knowledgeSource%'`;
                expect(waiting!.count).toBe(1);
            },
            { timeout: 4000 },
        );
        await tx.$executeRaw`UPDATE "knowledgeSource" SET text = 'Council meeting at 7 pm' WHERE id = ${page.id}`;
        return { save };
    });
    expect(await saving.save).toMatchObject({ title: "First page", text: "Council meeting at 7 pm" });
});

it("keeps a delegated editor's submission out of live answers until approved and refuses another category", async () => {
    const { context, category, source } = await setup();
    const other = await saveCategory(context, { title: "Finance" });
    const secret = await saveSource(context, { ...source, categoryId: other.id, title: "Budget", text: "Budget is private" });
    const editor = await delegate(context, category.id, "approval");
    const submitted = await saveSource(editor, { ...source, title: "Choir", text: "Council meeting at 9 pm" });
    expect(submitted).toMatchObject({ approval: "pending" });
    await index(submitted);
    expect(await searchKnowledge(context, "Council")).toEqual([]);
    await expect(patchSource(editor, secret.id, { title: "Mine" })).rejects.toMatchObject({ status: 403 });
    await expect(saveSource(editor, { ...source, categoryId: other.id })).rejects.toMatchObject({ status: 403 });
    await expect(deleteKnowledge(editor, "sources", submitted.id)).rejects.toMatchObject({ status: 403 });
    await expect(approveSource(editor, submitted.id)).rejects.toMatchObject({ status: 403 });
    const publications = async () =>
        (await knowledgeHistory(context, { page: 1, pageSize: 50, sort: "createdAt:desc" })).data.filter(
            (entry) => entry.action === "knowledgeSource.publish" && entry.entityId === submitted.id,
        );
    // Published only once approved, so the history never shows a pending change as live.
    expect(await publications()).toEqual([]);
    const approved = await approveSource(context, submitted.id);
    expect(approved).toMatchObject({ approval: "approved" });
    expect(await publications()).toHaveLength(1);
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ title: "Choir" }]);
    // A live source stays live: the editor who needs approval can neither change nor unpublish it alone.
    for (const patch of [{ text: "Council meeting at 10 pm" }, { published: false }])
        await expect(patchSource(editor, submitted.id, patch)).rejects.toMatchObject({ status: 403, code: "KNOWLEDGE_SOURCE_LIVE" });
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ title: "Choir" }]);
    // A direct editor publishes at once.
    const direct = await delegate(context, other.id, "direct");
    expect(await saveSource(direct, { ...source, categoryId: other.id, title: "Offering" })).toMatchObject({ approval: "approved" });
    const history = await knowledgeHistory(context, { page: 1, pageSize: 50, sort: "createdAt:desc" });
    expect(history.data.map((entry) => entry.action)).toEqual(
        expect.arrayContaining([
            "knowledgeCategory.create",
            "knowledgeSource.create",
            "knowledgeSource.publish",
            "knowledgeSource.approve",
            "knowledgeDelegate.create",
        ]),
    );
    expect(JSON.stringify(history)).not.toContain("Council meeting");
    await expect(knowledgeHistory(editor, { page: 1, pageSize: 50, sort: "createdAt:desc" })).rejects.toMatchObject({ status: 403 });
});

it("keeps the readers of a source for specific people when its editor may not list the Church's people", async () => {
    const { context, category, source } = await setup();
    const { person } = await personWithoutLogin(context.church, { name: "Rosa Lima" });
    const { person: other } = await personWithoutLogin(context.church);
    const people = { ...source, visibility: "persons" as const, targets: [person.id] };
    const editor = await delegate(context, category.id, "direct");
    const refusal = { status: 403, code: "KNOWLEDGE_AUDIENCE_PEOPLE" };
    expect(await knowledgeEditor(editor)).toMatchObject({ administrator: false, choosesPeople: false });
    expect(await knowledgeEditor(context)).toMatchObject({ administrator: true, choosesPeople: true });

    await expect(saveSource(editor, people)).rejects.toMatchObject(refusal);
    const open = await saveSource(editor, source);
    await expect(patchSource(editor, open.id, { visibility: "persons", targets: [person.id] })).rejects.toMatchObject(refusal);

    const kept = await saveSource(context, people);
    for (const patch of [
        { visibility: "church" as const },
        { visibility: "church" as const, targets: [] },
        { targets: [person.id, other.id] },
        { targets: [other.id] },
    ])
        await expect(patchSource(editor, kept.id, patch)).rejects.toMatchObject(refusal);
    const readers = { visibility: "persons", targets: [person.id], targetNames: [{ id: person.id, name: "Rosa Lima" }] };
    expect(await patchSource(editor, kept.id, { title: "Agenda" })).toMatchObject({ title: "Agenda", ...readers });
    // Someone who left the Church since then doesn't stop the editor, who could not take them out
    await deactivateLink(await db.link.findFirstOrThrow({ where: { personId: person.id } }));
    expect(await patchSource(editor, kept.id, { title: "Minutes" })).toMatchObject({ title: "Minutes", targets: [person.id] });
});

it("lets a delegated editor who leads a Ministry choose specific people", async () => {
    const { context, category, source } = await setup();
    const { person } = await personWithoutLogin(context.church);
    const editor = await delegate(context, category.id, "direct");
    const music = await ministryRow(context.church, "Music");
    await db.ministryLeader.create({ data: { ministryId: music.id, linkId: editor.link!.id } });
    const leader = await resolveChurchContext(editor.actor, { id: context.church.id });
    expect(await knowledgeEditor(leader)).toMatchObject({ administrator: false, choosesPeople: true });
    const saved = await saveSource(leader, { ...source, visibility: "persons", targets: [person.id] });
    expect(await patchSource(leader, saved.id, { visibility: "church", targets: [] })).toMatchObject({ visibility: "church", targets: [] });
});

it("refuses an upload past the Church's document, file size or storage quota and reports usage against them", async () => {
    const { operator, context, source } = await setup();
    const upload = async (size: number) => {
        const bytes = Buffer.from("# Notes\n" + "a".repeat(size));
        const file = await createUpload(context.actor, {
            fileName: "notes.md",
            contentType: "text/markdown",
            body: new Response(new Uint8Array(bytes)).body,
            declaredSize: bytes.length,
        });
        const { text, ...rest } = source;
        void text;
        return saveSource(context, { ...rest, uploadId: file.id });
    };
    await changeAI(operator, { op: "configure", knowledgeQuota: { documents: 3, fileMegabytes: 1, totalMegabytes: 1.5 } });
    await expect(upload(1.2 * 1024 * 1024)).rejects.toMatchObject({ status: 400, code: "KNOWLEDGE_FILE_TOO_LARGE" });
    await upload(800 * 1024);
    await expect(upload(800 * 1024)).rejects.toMatchObject({ status: 409, code: "KNOWLEDGE_QUOTA_STORAGE" });
    await saveSource(context, source);
    await saveSource(context, source);
    await expect(saveSource(context, source)).rejects.toMatchObject({ status: 409, code: "KNOWLEDGE_QUOTA_DOCUMENTS" });
    const today = new Date().toISOString().slice(0, 10);
    const report = await churchUsageReport(context, { from: today, to: today });
    expect(report.knowledge).toMatchObject({
        documents: 3,
        storedBytes: expect.any(Number),
        quota: { documents: 3, fileMegabytes: 1, totalMegabytes: 1.5, embeddingTokens: null },
    });
    expect(report.knowledge.storedBytes).toBeGreaterThan(800 * 1024);
});

it("stops indexing at the monthly embedding quota and warns the Church's administrators once", async () => {
    const { operator, context, source } = await setup();
    // Each call reports 10 tokens; a passage is estimated at 6 before it is sent.
    await changeAI(operator, { op: "configure", knowledgeQuota: { embeddingTokens: 24 } });
    for (const title of ["One", "Two"]) await index(await saveSource(context, { ...source, title }));
    const third = await saveSource(context, { ...source, title: "Three" });
    vi.mocked(invoke).mockClear();
    await expect(index(third)).rejects.toThrow();
    expect(vi.mocked(invoke)).not.toHaveBeenCalled();
    expect(await db.knowledgeSource.findUniqueOrThrow({ where: { id: third.id }, select: { status: true } })).toEqual({ status: "failed" });
    await changeAI(operator, { op: "configure", knowledgeQuota: { embeddingTokens: 20 } });
    await expect(saveSource(context, { ...source, title: "Four" })).rejects.toMatchObject({
        status: 409,
        code: "KNOWLEDGE_QUOTA_EMBEDDING",
    });
    const notices = await db.notification.findMany({
        where: { churchId: context.church.id, kind: "assistantBudget" },
        select: { content: true },
    });
    const events = notices.map(({ content }) => (content as { assistantBudget: { event: string; percent: number } }).assistantBudget);
    expect(events).toEqual([{ event: "knowledge", percent: 80 }]);
});

it("rebuilds the index for a new embedding model while the previous one keeps answering, then cuts over atomically", async () => {
    const { operator, context, source } = await setup();
    const row = await saveSource(context, source);
    await index(row);
    await changeAI(operator, { op: "save", id: "next", kind: "openai", model: "next", apiKey: "key" });
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (model, _k, _s, request) => {
        if (request.check === "embedding") calls.push(model.id);
        return request.check === "embedding" ? { ...embedded(request), tokens: 4 } : {};
    });
    await changeAI(operator, { op: "probe", id: "next", check: "embedding", acceptCharges: true });
    await changeAI(operator, { op: "configure", routes: { embedding: { override: "next", fallbacks: [] } } });
    // Routing another model never moves the live index by itself.
    const status = await knowledgeIndexStatus(operator);
    expect(status).toMatchObject({ serving: "main", routed: "next", building: null, estimate: { model: "next", cost: null } });
    expect(status.estimate!.tokens).toBeGreaterThan(0);
    await expect(changeAI(operator, { op: "reindex", id: "next" } as never)).rejects.toThrow();
    await changeAI(operator, { op: "reindex", id: "next", acceptCost: true });
    expect(await queuedJobs("assistant.reindex")).not.toEqual([]);
    calls.length = 0;
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ title: "Minutes" }]);
    expect(calls).toEqual(["main"]);
    expect(await knowledgeIndexStatus(operator)).toMatchObject({ serving: "main", building: "next", progress: { done: 0, total: 1 } });
    await rebuildKnowledgeIndex();
    expect(await knowledgeIndexStatus(operator)).toMatchObject({ serving: "next", routed: "next", building: null });
    calls.length = 0;
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ title: "Minutes" }]);
    expect(calls).toEqual(["next"]);
    const models = await db.knowledgeChunk.findMany({ where: { sourceId: row.id }, select: { model: true } });
    expect(new Set(models.map((m) => JSON.parse(m.model)[0]))).toEqual(new Set(["next"]));
});

it("lets the index follow the routed model again once the model it was pinned to is removed", async () => {
    const { operator, context, source } = await setup();
    await changeAI(operator, { op: "save", id: "old", kind: "openai", model: "old", apiKey: "key" });
    await changeAI(operator, { op: "probe", id: "old", check: "embedding", acceptCharges: true });
    await changeAI(operator, { op: "configure", routes: { embedding: { override: "old", fallbacks: [] } } });
    await index(await saveSource(context, source));
    await changeAI(operator, { op: "configure", routes: {} });
    expect(await knowledgeIndexStatus(operator)).toMatchObject({ serving: "old", routed: "main" });
    await changeAI(operator, { op: "remove", id: "old" });
    expect(await knowledgeIndexStatus(operator)).toMatchObject({ serving: "main", routed: "main" });
    const row = await saveSource(context, { ...source, title: "Agenda" });
    await index(row);
    expect(await db.knowledgeSource.findUniqueOrThrow({ where: { id: row.id }, select: { status: true } })).toEqual({ status: "ready" });
});

it("stops a rebuild, and says so, when a source does not fit the new model's context", async () => {
    const { operator, context, source } = await setup();
    await index(await saveSource(context, { ...source, text: "Council ".repeat(800) }));
    // One byte of context: the source would need more than 5,000 passages.
    await changeAI(operator, { op: "save", id: "tiny", kind: "openai", model: "tiny", apiKey: "key", context: 1 });
    await changeAI(operator, { op: "probe", id: "tiny", check: "embedding", acceptCharges: true });
    await changeAI(operator, { op: "configure", routes: { embedding: { override: "tiny", fallbacks: [] } } });
    await changeAI(operator, { op: "reindex", id: "tiny", acceptCost: true });
    await rebuildKnowledgeIndex();
    expect(await knowledgeIndexStatus(operator)).toMatchObject({ serving: "main", building: null, stopped: "tiny" });
    expect((await searchKnowledge(context, "Council"))[0]).toMatchObject({ title: "Minutes" });
    // Asking again clears the notice until the rebuild stops once more.
    await changeAI(operator, { op: "reindex", id: "tiny", acceptCost: true });
    expect(await knowledgeIndexStatus(operator)).toMatchObject({ building: "tiny", stopped: null });
});

it("never calls an external embedding model once local-only mode starts in the middle of a rebuild", async () => {
    const url = "http://127.0.0.1:11434/v1";
    vi.spyOn(env.AI_LOCAL_URLS, "includes").mockImplementation((value) => value === url);
    // A local model verified for conversation and embeddings, so local-only mode keeps the assistant on.
    const { operator, context, source } = await setup([{ id: "main" }, { id: "local", url, checks: ["embedding"] }], ["local"]);
    const row = await saveSource(context, source);
    await index(row);
    await changeAI(operator, { op: "probe", id: "local", check: "embedding", acceptCharges: true });
    const conversation = { override: null, fallbacks: ["local"] };
    await changeAI(operator, { op: "configure", routes: { conversation, embedding: { override: "local", fallbacks: [] } } });
    expect(await knowledgeIndexStatus(operator)).toMatchObject({ serving: "main", routed: "local" });
    await changeAI(operator, { op: "reindex", id: "local", acceptCost: true });
    await changeAI(operator, { op: "configure", localOnly: true });
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (model, _k, _s, request) => {
        calls.push(model.id);
        return embedded(request);
    });
    // The previous external index stops answering rather than call its model.
    expect(await searchKnowledge(context, "Council")).toEqual([]);
    expect(calls).toEqual([]);
    await rebuildKnowledgeIndex();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((id) => id === "local")).toBe(true);
    expect(await knowledgeIndexStatus(operator)).toMatchObject({ serving: "local", building: null });
    expect(await searchKnowledge(context, "Council")).toMatchObject([{ title: "Minutes" }]);
    expect(calls).not.toContain("main");
    expect((await getChurchAssistant(context)).knowledge).toBe(true);
});
