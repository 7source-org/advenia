import { listAuditLogs } from "@/features/audit/service";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { expect, it, vi } from "vitest";
import { instanceAdministrator, regularLogin, apiKeyActorFor } from "@test/db/factories";
import { getAI, changeAI } from "./service";
import { invoke } from "@/lib/integrations/ai/client";
import { runAI } from "./gateway";
import { env } from "@/lib/env";
import { instanceScope } from "./usage";

const scope = instanceScope("probe");

const primary = { op: "save", id: "main", kind: "openai", model: "example", apiKey: "secret-for-test" } as const;
it("keeps keys write-only and configuration session-only and versioned", async () => {
    const { actor, login } = await instanceAdministrator();
    const initial = await getAI(actor);
    expect(initial.localOnly).toBe(false);
    const result = await changeAI(actor, primary, initial.updatedAt);
    expect(result.models[0].hasKey).toBe(true);
    expect(JSON.stringify([result, await getAI(actor)])).not.toContain(primary.apiKey);
    const logs = await listAuditLogs(actor, listAuditLogsQuery.parse({ action: "instance.ai-updated" }));
    expect(logs.data).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain(primary.apiKey);
    await expect(changeAI(actor, primary, initial.updatedAt)).rejects.toMatchObject({ status: 412 });
    await expect(getAI(apiKeyActorFor(login))).rejects.toMatchObject({ status: 403 });
    await expect(changeAI((await regularLogin()).actor, primary)).rejects.toMatchObject({ status: 403 });
});

vi.mock("@/lib/integrations/ai/client", () => ({ invoke: vi.fn() }));
const probe = (check: "conversation" | "tools" | "embedding" | "transcription", id = "main") =>
    ({ op: "probe", id, check, acceptCharges: true }) as const;
const enable = { op: "configure", primary: "main", enabled: true } as const;
it("requires both checks, leaves optional capabilities unavailable and isolates drafts", async () => {
    const { actor } = await instanceAdministrator();
    vi.mocked(invoke).mockResolvedValue({ text: "hello" });
    await changeAI(actor, primary);
    await changeAI(actor, probe("conversation"));
    await expect(changeAI(actor, enable)).rejects.toMatchObject({ status: 409 });
    vi.mocked(invoke).mockResolvedValue({ tool: true });
    await changeAI(actor, probe("tools"));
    expect((await changeAI(actor, enable)).available).toEqual({ text: true, voice: false, knowledge: false });
    await changeAI(actor, { ...primary, id: "draft" });
    expect((await changeAI(actor, { ...primary, id: "draft", model: "other" })).enabled).toBe(true);
    expect((await changeAI(actor, { ...primary, model: "other" })).enabled).toBe(false);
});

it("never silently falls back and only accepts verified vectors up to 4000 dimensions", async () => {
    const { actor } = await instanceAdministrator();
    vi.mocked(invoke).mockResolvedValue({ text: "hello", tool: true, vector: Array(4096).fill(0) });
    for (const id of ["main", "other"]) {
        await changeAI(actor, { ...primary, id });
        await changeAI(actor, probe("conversation", id));
        await changeAI(actor, probe("tools", id));
    }
    await changeAI(actor, enable);
    expect((await changeAI(actor, probe("embedding"))).available.knowledge).toBe(false);
    await changeAI(actor, { ...primary, id: "small", dimensions: 3072 });
    vi.mocked(invoke).mockResolvedValue({ vector: Array(3072).fill(0) });
    await changeAI(actor, probe("embedding", "small"));
    expect(
        (await changeAI(actor, { op: "configure", routes: { embedding: { override: "small", fallbacks: [] } } })).available.knowledge,
    ).toBe(true);
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (m) => {
        calls.push(m.id);
        if (m.id === "main") throw Error();
        return { text: "ok" };
    });
    const request = { check: "conversation", prompt: "hello" } as const;
    await expect(runAI("conversation", request, scope)).rejects.toMatchObject({ status: 503 });
    expect(calls).toEqual(["main"]);
    await changeAI(actor, { op: "configure", routes: { conversation: { override: null, fallbacks: ["other"] } } });
    expect(await runAI("conversation", request, scope)).toEqual({ text: "ok" });
});

it("blocks hosted fallbacks and voice even with previous verification, including runtime failures", async () => {
    const { actor } = await instanceAdministrator();
    const url = "http://localhost:11434/v1";
    const trusted = vi.spyOn(env.AI_LOCAL_URLS, "includes").mockImplementation((value) => value === url);
    try {
        vi.mocked(invoke).mockResolvedValue({ text: "hello", tool: true });
        await changeAI(actor, primary);
        await changeAI(actor, { op: "save", kind: "ollama", id: "local", url, model: "example" });
        for (const id of ["main", "local"]) {
            await changeAI(actor, probe("conversation", id));
            await changeAI(actor, probe("tools", id));
        }
        await changeAI(actor, probe("transcription"));
        const status = await changeAI(actor, {
            ...enable,
            primary: "local",
            localOnly: true,
            routes: { conversation: { override: null, fallbacks: ["main"] }, transcription: { override: "main", fallbacks: [] } },
        });
        expect(status.available.voice).toBe(false);
        const calls: string[] = [];
        vi.mocked(invoke).mockImplementation(async (m) => {
            calls.push(m.id);
            return {};
        });
        await expect(changeAI(actor, probe("transcription"))).rejects.toMatchObject({ status: 503 });
        await expect(
            runAI("transcription", { check: "transcription", mime: "audio/wav", audio: Buffer.alloc(1) }, scope),
        ).rejects.toMatchObject({
            status: 503,
        });
        await expect(runAI("conversation", { check: "conversation", prompt: "hello" }, scope)).rejects.toMatchObject({ status: 503 });
        expect(calls).toEqual(["local"]);
        expect((await getAI(actor)).enabled).toBe(false);
    } finally {
        trusted.mockRestore();
    }
});

it("changing only the vector size keeps text verification and removes the old vector approval", async () => {
    const { actor } = await instanceAdministrator();
    vi.mocked(invoke).mockResolvedValue({ text: "hello", tool: true, vector: [1, 2, 3] });
    await changeAI(actor, primary);
    for (const check of ["conversation", "tools", "embedding"] as const) await changeAI(actor, probe(check));
    await changeAI(actor, enable);
    const result = await changeAI(actor, { ...primary, apiKey: undefined, dimensions: 2 });
    expect(result.enabled).toBe(true);
    expect(result.available.knowledge).toBe(false);
    expect((await changeAI(actor, { op: "remove", id: "main" })).models).toEqual([]);
});

it("skips partially verified conversation models and never repeats a paid candidate", async () => {
    const { actor } = await instanceAdministrator();
    vi.mocked(invoke).mockResolvedValue({ text: "hello", tool: true });
    for (const id of ["main", "a", "b", "c"]) {
        await changeAI(actor, { ...primary, id });
        await changeAI(actor, probe("conversation", id));
        if (id !== "main") await changeAI(actor, probe("tools", id));
    }
    await changeAI(actor, { ...enable, routes: { conversation: { override: null, fallbacks: ["a", "b", "a", "c"] } } });
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (m) => {
        calls.push(m.id);
        if (m.id === "a") throw Error("Unavailable");
        return m.id === "b" ? {} : { text: m.id };
    });
    expect(await runAI("conversation", { check: "conversation", prompt: "hello" }, scope)).toMatchObject({ text: "c" });
    expect(calls).toEqual(["a", "b", "c"]);
    expect((await getAI(actor)).models.find((m) => m.id === "b")?.passed.conversation).toBe(false);
});

it("routes only verified audio containers and preserves the other formats on failure", async () => {
    const { actor } = await instanceAdministrator();
    vi.mocked(invoke).mockResolvedValue({ text: "hello", tool: true });
    await changeAI(actor, primary);
    await changeAI(actor, probe("conversation"));
    await changeAI(actor, probe("tools"));
    await changeAI(actor, enable);
    vi.mocked(invoke).mockImplementation(async (_m, _key, _timeout, request) =>
        request.check === "transcription" && ["audio/wav", "audio/webm"].includes(request.mime) ? { text: "hello" } : {},
    );
    await changeAI(actor, probe("transcription"));
    vi.mocked(invoke).mockClear().mockResolvedValue({});
    const request = { check: "transcription", audio: Buffer.alloc(1) } as const;
    await expect(runAI("transcription", { ...request, mime: "audio/ogg" }, scope)).rejects.toMatchObject({ code: "AI_AUDIO_UNSUPPORTED" });
    expect(invoke).not.toHaveBeenCalled();
    await expect(runAI("transcription", { ...request, mime: "audio/webm" }, scope)).rejects.toMatchObject({ status: 503 });
    expect((await getAI(actor)).models[0].formats).toEqual(["audio/wav"]);
});
