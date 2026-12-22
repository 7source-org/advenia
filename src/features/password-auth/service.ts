import { audit } from "@/lib/audit";
import { parseCookies } from "better-auth/cookies";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { type Actor, API_KEY_HEADER, auth, checkAppOrigin } from "@/lib/auth";
import { SECOND_FACTOR_LOCKOUT_SECONDS } from "@/lib/auth/constants";
import type { ForgotPasswordInput, SignInInput } from "@/lib/auth/schemas";
import { env } from "@/lib/env";
import type { PasswordChange, PasswordResult, Registration, SecondFactor } from "./schemas";

const authResponse = z.object({
    code: z.string().optional(),
    token: z.string().min(1).nullish(),
    twoFactorRedirect: z.boolean().optional(),
});

export function register({ name, email, password }: Registration, headers: Headers) {
    return authenticate("sign-up", { name, email, password }, headers);
}

export function signIn({ email, password }: SignInInput, headers: Headers) {
    return authenticate("sign-in", { email, password }, headers);
}

export async function completeSecondFactor({ method, code, trustDevice }: SecondFactor, headers: Headers): Promise<PasswordResult> {
    // A session cookie would switch Better Auth into enrollment mode.
    const pending = new Headers(headers);
    const name = (await auth.$context).createAuthCookie("two_factor").name;
    const challenge = parseCookies(headers.get("cookie") ?? "").get(name);
    pending.delete("cookie");
    if (challenge) pending.set("cookie", name + "=" + encodeURIComponent(challenge));
    const path = method === "totp" ? "two-factor/verify-totp" : "two-factor/verify-backup-code";
    const { response, data } = await postAuth(path, { code, trustDevice }, pending);
    if (data.code === "INVALID_CODE" || data.code === "INVALID_BACKUP_CODE" || response.status === 409) {
        throw ApiError.unauthorized("Invalid second factor code", "INVALID_SECOND_FACTOR_CODE");
    }
    if (response.status === 400 || response.status === 401) {
        throw ApiError.unauthorized("Sign in again to start a new challenge", "INVALID_SECOND_FACTOR_CHALLENGE");
    }
    return authenticated(response, data.token);
}

function authenticated(response: Response, token?: string | null): PasswordResult {
    if (response.status === 403) throw ApiError.forbidden("Untrusted origin", "UNTRUSTED_APP_ORIGIN");
    if (!response.ok || !token) throw new Error("Unexpected password authentication response");
    return { outcome: { status: "authenticated" }, cookies: response.headers.getSetCookie() };
}

// Use the HTTP handler so Better Auth applies the same origin checks and per-path rate limits as on the web.
async function postAuth(path: string, input: object, headers: Headers) {
    if (headers.has(API_KEY_HEADER)) throw ApiError.forbidden("API keys cannot sign in", "SESSION_REQUIRED");
    const forwarded = new Headers(headers);
    const expo = checkAppOrigin(headers);
    if (expo && !headers.has("origin")) forwarded.set("origin", expo);
    forwarded.set("content-type", "application/json");
    const response = await auth.handler(
        new Request(new URL(`/api/auth/${path}`, env.BETTER_AUTH_URL), {
            method: "POST",
            headers: forwarded,
            body: JSON.stringify(input),
        }),
    );
    const parsed = authResponse.safeParse(await response.json());
    if (!parsed.success) throw new Error("Unexpected password authentication response");
    if (response.status === 429) {
        // The path limiter sends a countdown. For account lockout, allow a full lockout window.
        const retryAfter =
            parsed.data.code === "ACCOUNT_TEMPORARILY_LOCKED"
                ? SECOND_FACTOR_LOCKOUT_SECONDS
                : Number(response.headers.get("x-retry-after") ?? 60);
        throw ApiError.tooManyRequests(retryAfter);
    }
    if (parsed.data.code === "BANNED_USER") throw ApiError.forbidden("Login disabled", "LOGIN_DISABLED");
    return { response, data: parsed.data };
}

async function authenticate(
    action: "sign-in" | "sign-up",
    input: SignInInput & { name?: string },
    headers: Headers,
): Promise<PasswordResult> {
    const { response, data } = await postAuth(action + "/email", input, headers);
    if (data.code === "EMAIL_NOT_VERIFIED" || (action === "sign-up" && response.ok && data.token === null)) {
        return { outcome: { status: "verificationRequired" }, cookies: [] };
    }
    if (data.code === "INVALID_EMAIL_OR_PASSWORD") throw ApiError.unauthorized("Invalid e-mail or password", "INVALID_CREDENTIALS");
    if (data.code === "EMAIL_PASSWORD_SIGN_UP_DISABLED") throw ApiError.forbidden("Registration is closed", "SIGN_UP_DISABLED");
    if (data.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") throw ApiError.conflict("E-mail already in use", "EMAIL_TAKEN");
    if (response.ok && action === "sign-in" && data.twoFactorRedirect === true) {
        return { outcome: { status: "secondFactorRequired" }, cookies: response.headers.getSetCookie() };
    }
    return authenticated(response, data.token);
}

export async function requestPasswordReset({ email }: ForgotPasswordInput, headers: Headers) {
    const { response } = await postAuth("request-password-reset", { email, redirectTo: "/reset-password" }, headers);
    if (response.status === 403) throw ApiError.forbidden("Untrusted origin", "UNTRUSTED_APP_ORIGIN");
    if (!response.ok) throw new Error("Unexpected password recovery response");
}

export async function changePassword(
    actor: Actor,
    { currentPassword, newPassword }: PasswordChange,
    headers: Headers,
): Promise<PasswordResult> {
    if (actor.via !== "session" || !actor.sessionId) throw ApiError.forbidden("A signed-in session is required", "SESSION_REQUIRED");
    const session = await auth.api.getSession({ headers });
    if (session?.session.id !== actor.sessionId || session.user.id !== actor.userId) throw ApiError.unauthorized();
    const { response, data } = await postAuth("change-password", { currentPassword, newPassword, revokeOtherSessions: true }, headers);
    if (data.code === "INVALID_PASSWORD" || data.code === "CREDENTIAL_ACCOUNT_NOT_FOUND")
        throw ApiError.unauthorized("Invalid current password", "INVALID_CREDENTIALS");
    if (response.status === 401) throw ApiError.unauthorized();
    const result = authenticated(response, data.token);
    await audit({ action: "password.change", userId: actor.userId });
    return result;
}
