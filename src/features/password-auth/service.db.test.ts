import { instanceAdministrator, passwordLogin } from "@test/db/factories";
import { updateUser } from "@/features/users/service";
import { expect, it } from "vitest";
import { auth } from "@/lib/auth";
import { register, signIn } from "./service";

const login = { name: "Alice Example", email: "alice@example.com", password: "a-long-password" };
const headers = new Headers({ "x-forwarded-for": "192.0.2.1" });

function sessionFrom(cookies: string[]) {
    const cookie = cookies.map((value) => value.split(";")[0]).join("; ");
    return auth.api.getSession({ headers: { cookie } });
}

it("refuses API keys even when called directly with valid credentials", async () => {
    await passwordLogin(login);
    const keyed = new Headers({ "x-api-key": "test-key" });
    await expect(signIn(login, keyed)).rejects.toMatchObject({ status: 403, code: "SESSION_REQUIRED" });
    await expect(register(login, keyed)).rejects.toMatchObject({ status: 403, code: "SESSION_REQUIRED" });
});

it("refuses registration on a closed Instance but signs in a verified login", async () => {
    await expect(register(login, headers)).rejects.toMatchObject({ status: 403, code: "SIGN_UP_DISABLED" });
    await passwordLogin(login);
    const result = await signIn(login, headers);
    expect(result.outcome).toEqual({ status: "authenticated" });
    expect((await sessionFrom(result.cookies))?.user.email).toBe(login.email);
});

it("rejects wrong passwords and deactivated logins", async () => {
    const user = await passwordLogin(login);
    await expect(signIn({ ...login, password: "incorrect" }, headers)).rejects.toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
    await updateUser((await instanceAdministrator()).actor, user.id, { active: false });
    await expect(signIn(login, headers)).rejects.toMatchObject({ status: 403, code: "LOGIN_DISABLED" });
});

it("shares the web registration budget", async () => {
    for (let i = 0; i < 3; i++) {
        const web = await auth.handler(
            new Request("http://localhost:3000/api/auth/sign-up/email", {
                method: "POST",
                headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.1" },
                body: JSON.stringify(login),
            }),
        );
        expect(web.status).toBe(400);
    }
    await expect(register(login, headers)).rejects.toMatchObject({ status: 429, code: "TOO_MANY_REQUESTS" });
});

it("passes only a pending challenge when the login requires a second factor", async () => {
    await passwordLogin(login, { twoFactorEnabled: true });
    const result = await signIn(login, headers);
    expect(result.outcome).toEqual({ status: "secondFactorRequired" });
    expect(result.cookies.some((value) => value.includes("two_factor=2fa-"))).toBe(true);
    expect(await sessionFrom(result.cookies)).toBeNull();
});
