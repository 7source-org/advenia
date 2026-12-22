import { betterAuth } from "better-auth";
import { signedInLogin } from "@test/db/factories";
import { totp } from "@test/e2e/setup/totp";
import { expect, it, vi, afterEach } from "vitest";
import { auth } from "@/lib/auth";
import { completeSecondFactor, signIn } from "./service";

const login = { email: "alice@example.com", password: "a-long-password" };
function device(cookies: string[] = [], ip = "192.0.2.1") {
    return new Headers({ "x-forwarded-for": ip, cookie: cookies.map((value) => value.split(";")[0]).join("; ") });
}

async function enroll() {
    const { headers } = await signedInLogin(login);
    const enrollment = await auth.api.enableTwoFactor({ headers, body: { password: login.password } });
    if (enrollment.method !== "totp") throw new Error("Expected TOTP enrollment");
    const { totpURI, backupCodes } = enrollment;
    const secret = new URL(totpURI).searchParams.get("secret")!;
    await auth.api.verifyTOTP({ headers, body: { code: totp(secret) } });
    return { secret, backupCodes };
}

it("exchanges the password challenge for a session without trusting the device by default", async () => {
    const { secret } = await enroll();
    const pending = await signIn(login, device());
    const result = await completeSecondFactor({ method: "totp", code: totp(secret) }, device(pending.cookies));
    expect(result.outcome).toEqual({ status: "authenticated" });
    expect((await auth.api.getSession({ headers: device(result.cookies) }))?.user.email).toBe(login.email);
    expect(result.cookies.some((value) => value.includes(".two_factor=;") && value.includes("Max-Age=0"))).toBe(true);
    expect((await signIn(login, device(result.cookies))).outcome.status).toBe("secondFactorRequired");
});

afterEach(() => {
    vi.useRealTimers();
});

it("consumes backup codes once and rejects completed challenges even with a session", async () => {
    const { backupCodes } = await enroll();
    const input = { method: "backupCode", code: backupCodes[0] } as const;
    const first = await signIn(login, device());
    const session = await completeSecondFactor(input, device(first.cookies));
    expect((await auth.api.getSession({ headers: device(session.cookies) }))?.user.email).toBe(login.email);
    await expect(
        completeSecondFactor({ ...input, code: backupCodes[1] }, device([...session.cookies, ...first.cookies])),
    ).rejects.toMatchObject({ status: 401, code: "INVALID_SECOND_FACTOR_CHALLENGE" });
    const second = await signIn(login, device());
    await expect(completeSecondFactor(input, device(second.cookies))).rejects.toMatchObject({
        status: 401,
        code: "INVALID_SECOND_FACTOR_CODE",
    });
});

it("refuses a challenge after its ten minute lifetime", async () => {
    const { secret } = await enroll();
    const pending = await signIn(login, device());
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 601000);
    await expect(completeSecondFactor({ method: "totp", code: totp(secret) }, device(pending.cookies))).rejects.toMatchObject({
        status: 401,
        code: "INVALID_SECOND_FACTOR_CHALLENGE",
    });
});

function trustedDevice(cookies: string[]) {
    const trust = cookies.filter((value) => /\.trust_device=[^;]+/.test(value));
    expect(trust).toHaveLength(1);
    return device(trust);
}

it("honors trust only at the issuing Instance and expires it 30 days after the last renewal", async () => {
    const { secret } = await enroll();
    const pending = await signIn(login, device());
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const day = 86400000;
    const session = await completeSecondFactor({ method: "totp", code: totp(secret), trustDevice: true }, device(pending.cookies));
    const trusted = trustedDevice(session.cookies);
    // Even with the same login and verification store, another Instance has its own secret.
    const other = betterAuth({ ...auth.options, baseURL: "http://other.example.com", secret: crypto.randomUUID() });
    expect(await other.api.signInEmail({ headers: trusted, body: login })).toMatchObject({ twoFactorRedirect: true });
    vi.setSystemTime(start + 10 * day);
    const renewed = await signIn(login, trusted);
    expect(renewed.outcome.status).toBe("authenticated");
    vi.setSystemTime(start + 31 * day);
    const rotated = await signIn(login, trustedDevice(renewed.cookies));
    expect(rotated.outcome.status).toBe("authenticated");
    expect(rotated.cookies.some((value) => value.includes(".trust_device=") && value.includes("Max-Age=2592000"))).toBe(true);
    vi.setSystemTime(start + 61 * day + 1000);
    expect((await signIn(login, trustedDevice(rotated.cookies))).outcome.status).toBe("secondFactorRequired");
});

async function failFiveAttempts(cookies: string[], ip?: string) {
    for (let i = 0; i < 5; i++) {
        await expect(
            completeSecondFactor({ method: i < 3 ? "totp" : "backupCode", code: "wrong" }, device(cookies, ip)),
        ).rejects.toMatchObject({ status: 401, code: "INVALID_SECOND_FACTOR_CODE" });
    }
}

it("reports the account lockout after ten failures across password challenges", async () => {
    const { secret } = await enroll();
    for (const ip of ["192.0.2.3", "192.0.2.4"]) {
        const pending = await signIn(login, device([], ip));
        await failFiveAttempts(pending.cookies, ip);
    }
    const pending = await signIn(login, device());
    await expect(completeSecondFactor({ method: "totp", code: totp(secret) }, device(pending.cookies))).rejects.toMatchObject({
        status: 429,
        code: "TOO_MANY_REQUESTS",
        headers: { "Retry-After": "900" },
    });
});

it("shares the web rate limit and exhausts one challenge across both methods", async () => {
    await enroll();
    const pending = await signIn(login, device());
    await failFiveAttempts(pending.cookies);
    await expect(completeSecondFactor({ method: "totp", code: "wrong" }, device(pending.cookies))).rejects.toMatchObject({
        status: 429,
        code: "TOO_MANY_REQUESTS",
        headers: { "Retry-After": expect.stringMatching(/^\d+$/) },
    });
    const web = device(pending.cookies);
    web.set("content-type", "application/json");
    expect(
        (
            await auth.handler(
                new Request("http://localhost:3000/api/auth/two-factor/verify-totp", {
                    method: "POST",
                    headers: web,
                    body: JSON.stringify({ code: "wrong" }),
                }),
            )
        ).status,
    ).toBe(429);
    await expect(completeSecondFactor({ method: "backupCode", code: "wrong" }, device(pending.cookies, "192.0.2.2"))).rejects.toMatchObject(
        { status: 401, code: "INVALID_SECOND_FACTOR_CHALLENGE" },
    );
});

it("rejects an invalid challenge and never accepts API keys", async () => {
    const input = { method: "totp", code: "123456" } as const;
    const headers = device(["better-auth.two_factor=invalid"]);
    await expect(completeSecondFactor(input, headers)).rejects.toMatchObject({ status: 401, code: "INVALID_SECOND_FACTOR_CHALLENGE" });
    headers.set("x-api-key", "test-key");
    await expect(completeSecondFactor(input, headers)).rejects.toMatchObject({ status: 403, code: "SESSION_REQUIRED" });
});
