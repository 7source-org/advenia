import { expect, test } from "@playwright/test";
import { ADMIN } from "../setup/accounts";

const signUp = "/api/v1/auth/sign-up";
const signIn = "/api/v1/auth/sign-in";
const me = "/api/v1/me";
const expo = { "expo-origin": "advenia://", "x-skip-oauth-proxy": "true" };

test.use({ storageState: { cookies: [], origins: [] } });

test("a verified login retains personal access regardless of registration policy", async ({ request }) => {
    const headers = expo;
    const instance = await (await request.get("/api/v1/instance", { headers })).json();
    if (process.env.AUTH_SIGN_UP_ENABLED === "false") {
        expect(instance.signIn.signUp).toBe(false);
        const refused = await request.post(signUp, {
            headers,
            data: { name: "Closed Login", password: "native-password", email: `closed-${crypto.randomUUID()}@example.com` },
        });
        expect(refused.status()).toBe(403);
        expect((await refused.json()).error.code).toBe("SIGN_UP_DISABLED");
        expect((await request.get(me, { headers })).status()).toBe(401);
    }
    const signedIn = await request.post(signIn, { headers, data: { email: ADMIN.email, password: ADMIN.password } });
    expect(signedIn.status()).toBe(200);
    expect(await signedIn.json()).toEqual({ status: "authenticated" });
    const profile = await request.get(me, { headers });
    expect(profile.status()).toBe(200);
    expect((await profile.json()).email).toBe(ADMIN.email);
});

test("sign-in rejects passwords beyond the Instance limit", async ({ request }) => {
    const invalid = await request.post(signIn, { headers: expo, data: { email: "invalid@example.com", password: "x".repeat(129) } });
    expect(invalid.status()).toBe(400);
    expect((await invalid.json()).error.code).toBe("VALIDATION_ERROR");
});

test("Expo registers, signs out and signs back in with the same password", async ({ request }) => {
    const data = { email: `native-${crypto.randomUUID()}@example.com`, password: "native-password", name: "Native User" };
    const headers = { ...expo, "Idempotency-Key": crypto.randomUUID() };
    for (const password of ["short", "x".repeat(129)]) {
        const invalid = await request.post(signUp, { headers, data: { ...data, password } });
        expect(invalid.status()).toBe(400);
        expect((await invalid.json()).error.code).toBe("VALIDATION_ERROR");
    }
    const created = await request.post(signUp, { headers, data });
    expect(created.status()).toBe(201);
    if (process.env.AUTH_REQUIRE_EMAIL_VERIFICATION === "true") {
        expect(await created.json()).toEqual({ status: "verificationRequired" });
        expect((await request.get(me, { headers })).status()).toBe(401);
        const retry = await request.post(signIn, { headers, data });
        expect(retry.status()).toBe(200);
        expect(await retry.json()).toEqual({ status: "verificationRequired" });
        expect((await request.get(me, { headers })).status()).toBe(401);
        return;
    }
    expect(await created.json()).toEqual({ status: "authenticated" });
    expect(created.headers()["cache-control"]).toContain("no-store");
    const profile = await (await request.get(me, { headers })).json();
    expect(profile).toMatchObject({ email: data.email, name: data.name, authenticatedVia: "session" });
    const duplicate = await request.post(signUp, { headers, data });
    expect(duplicate.status()).toBe(409);
    expect((await duplicate.json()).error.code).toBe("EMAIL_TAKEN");
    expect((await request.delete(me + "/sessions/current", { headers })).status()).toBe(204);
    const wrong = await request.post(signIn, { headers, data: { ...data, password: "wrong" } });
    expect(wrong.status()).toBe(401);
    expect((await wrong.json()).error.code).toBe("INVALID_CREDENTIALS");
    expect((await request.get(me, { headers })).status()).toBe(401);
    const success = await request.post(signIn, { headers, data });
    expect(success.status()).toBe(200);
    expect(await success.json()).toEqual({ status: "authenticated" });
    expect((await (await request.get(me, { headers })).json()).id).toBe(profile.id);
});

test("password endpoints reject malformed requests and untrusted app origins", async ({ request }) => {
    for (const path of [signIn, signUp]) {
        const invalid = await request.post(path, { headers: { ...expo, "content-type": "application/json" }, data: "{" });
        expect(invalid.status()).toBe(400);
        expect((await invalid.json()).error.code).toBe("VALIDATION_ERROR");
        const denied = await request.post(path, { headers: { ...expo, origin: "https://untrusted.example" }, data: {} });
        expect(denied.status()).toBe(403);
        expect((await denied.json()).error.code).toBe("UNTRUSTED_APP_ORIGIN");
    }
});
