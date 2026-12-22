import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { API_KEY_HEADER, auth, checkAppOrigin } from "@/lib/auth";
import type { SignInInput } from "@/lib/auth/schemas";
import { env } from "@/lib/env";
import type { PasswordResult, Registration } from "./schemas";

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

// Use the HTTP handler so Better Auth applies the same origin checks and per-path rate limits as on the web.
async function authenticate(
    action: "sign-in" | "sign-up",
    input: SignInInput & { name?: string },
    headers: Headers,
): Promise<PasswordResult> {
    if (headers.has(API_KEY_HEADER)) throw ApiError.forbidden("API keys cannot sign in", "SESSION_REQUIRED");
    const forwarded = new Headers(headers);
    const expo = checkAppOrigin(headers);
    if (expo && !headers.has("origin")) forwarded.set("origin", expo);
    forwarded.set("content-type", "application/json");
    const response = await auth.handler(
        new Request(new URL(`/api/auth/${action}/email`, env.BETTER_AUTH_URL), {
            method: "POST",
            headers: forwarded,
            body: JSON.stringify(input),
        }),
    );
    if (response.status === 429) throw ApiError.tooManyRequests(Number(response.headers.get("x-retry-after") ?? 60));
    const parsed = authResponse.safeParse(await response.json());
    if (!parsed.success) throw new Error("Unexpected password authentication response");
    const data = parsed.data;
    if (data.code === "EMAIL_NOT_VERIFIED" || (action === "sign-up" && response.ok && data.token === null)) {
        return { outcome: { status: "verificationRequired" }, cookies: [] };
    }
    if (data.code === "INVALID_EMAIL_OR_PASSWORD") throw ApiError.unauthorized("Invalid e-mail or password", "INVALID_CREDENTIALS");
    if (data.code === "BANNED_USER") throw ApiError.forbidden("Login disabled", "LOGIN_DISABLED");
    if (data.code === "EMAIL_PASSWORD_SIGN_UP_DISABLED") throw ApiError.forbidden("Registration is closed", "SIGN_UP_DISABLED");
    if (data.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") throw ApiError.conflict("E-mail already in use", "EMAIL_TAKEN");
    if (response.status === 403) throw ApiError.forbidden("Untrusted origin", "UNTRUSTED_APP_ORIGIN");
    if (response.ok && action === "sign-in" && data.twoFactorRedirect === true) {
        return { outcome: { status: "secondFactorRequired" }, cookies: response.headers.getSetCookie() };
    }
    if (!response.ok || !data.token) throw new Error("Unexpected password authentication response");
    return { outcome: { status: "authenticated" }, cookies: response.headers.getSetCookie() };
}
