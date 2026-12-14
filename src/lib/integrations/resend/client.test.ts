import { afterEach, expect, it, vi } from "vitest";
import { sendResendEmail } from "./client";

vi.mock("@/lib/env", () => ({
    env: {
        RESEND_API_KEY: "re_example",
        RESEND_API_URL: "https://api.resend.com",
        RESEND_TIMEOUT_MS: 10_000,
        BETTER_AUTH_SECRET: "unit-test-secret",
    },
}));
vi.mock("@/lib/logger", () => ({ getLogger: async () => ({ info: vi.fn() }) }));

const mail = {
    from: "Advenia <app@example.com>",
    to: "recipient@example.com",
    subject: "An assignment",
    html: "<p>Assignments</p>",
    text: "Assignments",
    headers: { "List-Unsubscribe": "<https://example.com/stop>" },
};
const send = { kind: "notification", id: "c79ec762-6f66-4368-8005-c946b3b0ca23" } as const;

afterEach(() => {
    vi.unstubAllGlobals();
});

it("preserves the message and uses a stable key for the same logical send", async () => {
    const fetch = vi.fn(async (_url: URL, _request: RequestInit) => Response.json({ id: "9540a166-5c8d-4c2f-9c8c-0be936a1aee0" }));
    vi.stubGlobal("fetch", fetch);
    await expect(sendResendEmail(mail, send)).resolves.toMatchObject({ messageId: "9540a166-5c8d-4c2f-9c8c-0be936a1aee0" });
    await sendResendEmail(mail, send);
    await sendResendEmail(mail, { ...send, id: "7ad8baca-e72a-4b49-9a79-47ac8ae06758" });

    const requests = fetch.mock.calls;
    expect(String(requests[0]![0])).toBe("https://api.resend.com/emails");
    expect(JSON.parse(requests[0]![1].body as string)).toMatchObject({ ...mail, to: [mail.to] });
    const keys = requests.map(([, request]) => new Headers(request.headers).get("idempotency-key"));
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).not.toBe(keys[2]);
});

it("keeps provider response text private and lets the queue retry transient failures", async () => {
    const fetch = vi.fn(async () => Response.json({ name: "rate_limit_exceeded", message: mail.to }, { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    await expect(sendResendEmail(mail, send)).rejects.toMatchObject({
        retryable: true,
        message: "Resend rejected the e-mail (HTTP 429).",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
});
