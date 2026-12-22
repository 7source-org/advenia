import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test, type BrowserContext } from "@playwright/test";
import { newUserContext, signedInContext } from "../setup/users";

const me = "/api/v1/me";
const current = me + "/sessions/current";
const expo = { "expo-origin": "advenia://", "x-skip-oauth-proxy": "true" };

async function seed(context: BrowserContext, state: "due" | "expired") {
    const sessions = await (await context.request.get(me + "/sessions")).json();
    const { id } = sessions.find((s: { current: boolean }) => s.current);
    await promisify(execFile)(process.execPath, [
        "--env-file-if-exists=.env",
        "--import",
        "tsx",
        "tests/e2e/setup/session-expiry.ts",
        id,
        state,
    ]);
    return (await context.cookies()).map((c) => c.name + "=" + c.value).join("; ");
}

test("Expo renews a seeded session, restarts and ends only this device", async ({ browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const web = await signedInContext(browser, baseURL!, user);
    const cookie = await seed(context, "due");
    await context.close();
    const url = baseURL + me;
    const headers = { ...expo, cookie };
    expect((await fetch(url, { headers: { ...headers, origin: "https://untrusted.example" } })).status).toBe(403);
    for (const path of ["/api/v1/instance", me, me + "/preferences"]) {
        const denied = await fetch(baseURL + path, { headers: { ...headers, "expo-origin": "other://" } });
        expect(denied.status).toBe(403);
        expect((await denied.json()).error.code).toBe("UNTRUSTED_APP_ORIGIN");
    }
    const renewed = await fetch(url, { headers });
    expect(renewed.status).toBe(200);
    expect(renewed.headers.get("cache-control")).toContain("no-store");
    expect(await renewed.json()).toMatchObject({ email: user.email, authenticatedVia: "session" });
    const token = renewed.headers.getSetCookie().find((value) => value.includes("session_token="));
    expect(token).toMatch(/Max-Age=[1-9]/i);
    const restarted = { ...expo, cookie: token!.split(";")[0]! };
    const preferences = url + "/preferences";
    const reminders = await fetch(url + "/reminders", { headers: restarted });
    expect(reminders.status).toBe(200);
    expect(reminders.headers.get("cache-control")).toContain("no-store");
    expect(await reminders.json()).toMatchObject({ complete: true, reminders: [] });
    expect(
        (
            await fetch(preferences, {
                method: "PATCH",
                headers: { ...restarted, "Content-Type": "application/json" },
                body: JSON.stringify({ locale: "es-419" }),
            })
        ).status,
    ).toBe(200);
    expect(await (await fetch(preferences, { headers: restarted })).json()).toMatchObject({ locale: "es-419" });
    expect((await (await web.request.get(me + "/preferences")).json()).locale).toBe("es-419");
    const key = { "Idempotency-Key": crypto.randomUUID() };
    const out = await fetch(baseURL + current, { method: "DELETE", headers: { ...restarted, ...key } });
    expect(out.status).toBe(204);
    expect(out.headers.get("cache-control")).toContain("no-store");
    const cleared = out.headers.getSetCookie();
    for (const name of ["session_token", "session_data", "dont_remember"])
        expect(cleared.some((value) => value.includes(name + "=") && /Max-Age=0/i.test(value))).toBe(true);
    expect((await fetch(preferences, { headers: restarted })).status).toBe(401);
    expect((await fetch(url + "/reminders", { headers: restarted })).status).toBe(401);
    expect((await web.request.get(me)).status()).toBe(200);
    const second = await web.request.delete(current, { headers: key });
    expect(second.status()).toBe(204);
    expect(second.headers()["idempotent-replayed"]).toBeUndefined();
    expect((await web.request.get(me)).status()).toBe(401);
    await web.close();
});

test("expired Expo sessions lose access and deleting an account requires confirmation", async ({ browser, baseURL }) => {
    const { context, user } = await newUserContext(browser, baseURL!);
    const expired = await seed(context, "expired");
    expect((await fetch(baseURL + me, { headers: { ...expo, cookie: expired } })).status).toBe(401);
    expect((await fetch(baseURL + me + "/reminders", { headers: { ...expo, cookie: expired } })).status).toBe(401);
    const active = await signedInContext(browser, baseURL!, user);
    const remove = (confirmEmail: string) => active.request.delete(me, { headers: expo, data: { confirmEmail } });
    expect((await (await remove("wrong@example.com")).json()).error.code).toBe("EMAIL_CONFIRMATION_MISMATCH");
    expect((await remove(user.email)).status()).toBe(204);
    expect((await active.request.get(me, { headers: expo })).status()).toBe(401);
    await Promise.all([active.close(), context.close()]);
});
