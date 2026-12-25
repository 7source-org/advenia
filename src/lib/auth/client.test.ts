import { afterAll, expect, it, vi } from "vitest";
import { authClient } from "./client";

const network = vi.hoisted(() => {
    const fetch = vi.fn<() => Promise<Response>>();
    vi.stubGlobal("fetch", fetch);
    return fetch;
});
afterAll(() => void vi.unstubAllGlobals());

const refused = (status: number, body: object | null, headers: Record<string, string> = {}) =>
    network.mockResolvedValueOnce(
        new Response(body && JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } }),
    );
const attempt = async () => (await authClient.signIn.email({ email: "ana@example.com", password: "a-long-password" })).error;

it("tells how long to wait after a limit, which the server says in a header", async () => {
    refused(429, { message: "Too many requests." }, { "x-retry-after": "42" });
    expect(await attempt()).toMatchObject({ status: 429, message: "Too many requests.", retryAfter: 42 });
    refused(429, null, { "x-retry-after": "7" });
    expect(await attempt()).toMatchObject({ status: 429, retryAfter: 7 });
});

it("leaves every other refusal as it came", async () => {
    refused(429, { code: "ACCOUNT_TEMPORARILY_LOCKED" });
    expect(await attempt()).not.toHaveProperty("retryAfter");
    refused(401, { code: "INVALID_EMAIL_OR_PASSWORD" }, { "x-retry-after": "42" });
    const error = await attempt();
    expect(error).toMatchObject({ status: 401, code: "INVALID_EMAIL_OR_PASSWORD" });
    expect(error).not.toHaveProperty("retryAfter");
});
