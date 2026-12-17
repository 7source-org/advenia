// @vitest-environment node
import { expect, it, vi } from "vitest";
import { requestOutbound } from "@/lib/webhooks/http";
import { invoke } from "./client";
vi.mock("@/lib/logger", () => ({ getLogger: async () => ({ info: vi.fn() }) }));
vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));
const provider = vi.mocked(requestOutbound);
const call = () =>
    invoke({ id: "test", kind: "openai", model: "example" }, "test", 3, { check: "conversation", prompt: "hello" }, async () => {});
it("retries transient responses only and distinguishes zero cost from missing", async () => {
    provider
        .mockResolvedValueOnce({ status: 429, body: "", retryAfter: "0" })
        .mockResolvedValueOnce({ status: 503, body: "" })
        .mockResolvedValueOnce({
            status: 200,
            body: JSON.stringify({
                choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }],
                usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3, cost: 0 },
            }),
        });
    expect(await call()).toMatchObject({ text: "hello", tokens: 3, charge: 0 });
    expect(provider).toHaveBeenCalledTimes(3);
});
it.each([400, 401, 302, 200])("never retries permanent failures or malformed success (%s)", async (status) => {
    provider.mockReset().mockResolvedValue({ status, body: "{}" });
    expect(await call().catch(() => null)).toEqual(status === 302 ? null : {});
    expect(provider).toHaveBeenCalledTimes(1);
});

it("preserves multipart audio and the MIME type on the protected transport", async () => {
    provider.mockReset().mockResolvedValue({ status: 200, body: JSON.stringify({ text: "Hello" }) });
    const response = await invoke(
        { id: "speech", kind: "openai", model: "whisper-1" },
        "test",
        5,
        { check: "transcription", mime: "audio/wav", audio: Buffer.from("RIFF0000WAVEfmt ") },
        async () => {},
    );
    expect(response.text).toBe("Hello");
    const [, options] = provider.mock.calls[0];
    expect(options.headers["content-type"]).toContain("multipart/form-data");
    expect(options.binary?.toString()).toContain("audio.wav");
});
it("requests dimension reduction and accepts a validated vector", async () => {
    provider.mockReset().mockResolvedValue({
        status: 200,
        body: JSON.stringify({ data: [{ index: 0, embedding: [1, 2, 3] }], usage: { prompt_tokens: 1, total_tokens: 1 } }),
    });
    const response = await invoke(
        { id: "vector", kind: "openai", model: "text-embedding-3-large", dimensions: 3 },
        "test",
        5,
        { check: "embedding", prompt: "hello" },
        async () => {},
    );
    expect(response.vector).toEqual([1, 2, 3]);
    expect(JSON.parse(provider.mock.calls[0][1].binary!.toString()).dimensions).toBe(3);
});
it("keeps retry-after beyond the deadline from causing another call", async () => {
    provider.mockReset().mockResolvedValue({ status: 429, body: "", retryAfter: "600" });
    await expect(call()).rejects.toThrow();
    expect(provider).toHaveBeenCalledTimes(1);
});
