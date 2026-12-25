import { afterEach, expect, it, vi } from "vitest";
import { queuedEmails } from "@test/db/emails";
import { auth } from "@/lib/auth";
import { register, signIn } from "./service";

vi.mock("@/lib/env", async (original) => {
    const { env } = await original<typeof import("@/lib/env")>();
    return { env: { ...env, AUTH_SIGN_UP_ENABLED: true, AUTH_REQUIRE_EMAIL_VERIFICATION: true } };
});

it("keeps registration and subsequent sign-in pending until web verification", async () => {
    const login = { name: "Eva Example", email: "eva@example.com", password: "a-long-password" };
    const headers = new Headers({ "x-forwarded-for": "192.0.2.2" });
    const pending = { outcome: { status: "verificationRequired" }, cookies: [] };
    expect(await register(login, headers)).toEqual(pending);
    expect(await signIn(login, headers)).toEqual(pending);
    const mail = {
        template: "verify-email",
        to: login.email,
        props: { url: expect.stringMatching(/^http:\/\/localhost:3000\/api\/auth\/verify-email\?/) },
    };
    expect(await queuedEmails()).toMatchObject([mail, mail]);
    // Better Auth masks duplicate registration when verification is required.
    expect(await register(login, headers)).toEqual(pending);
});

afterEach(() => void vi.useRealTimers());

it("a confirmation link opens the sign-in page: signed in when it works, with the reason when it expired", async () => {
    const login = { name: "Ivo Example", email: "ivo@example.com", password: "a-long-password" };
    const headers = new Headers({ "x-forwarded-for": "192.0.2.3" });
    await register(login, headers);
    await signIn(login, headers);
    const links = (await queuedEmails()).map((mail) => (mail.template === "verify-email" ? mail.props.url : ""));
    expect(links).toHaveLength(2);
    // Nothing of where the person was going is in the e-mail
    for (const link of links) expect(new URL(link).searchParams.get("callbackURL")).toBe("/sign-in");
    const follow = (link: string) => auth.handler(new Request(link));

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61 * 60 * 1000 });
    const expired = await follow(links[0]!);
    expect(expired.headers.get("location")).toBe("/sign-in?error=TOKEN_EXPIRED");
    expect(expired.headers.getSetCookie()).toEqual([]);
    vi.useRealTimers();

    const confirmed = await follow(links[1]!);
    expect(confirmed.headers.get("location")).toBe("/sign-in");
    expect(confirmed.headers.getSetCookie().join()).toContain("session_token");
});
