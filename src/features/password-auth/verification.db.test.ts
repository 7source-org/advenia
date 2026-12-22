import { expect, it, vi } from "vitest";
import { queuedEmails } from "@test/db/emails";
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
