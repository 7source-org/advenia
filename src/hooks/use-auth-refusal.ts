import { useTranslations } from "next-intl";
import { useCallback } from "react";

/** The `error` of Better Auth's client. Its `message` is always in English and is left out on purpose: lint refuses it. */
type AuthError = { code?: string; status?: number; statusText?: string };

/** Codes that say the same as another one. */
const SAME: Record<string, string> = {
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "USER_ALREADY_EXISTS",
    SESSION_EXPIRED: "UNAUTHORIZED",
    SESSION_NOT_FRESH: "UNAUTHORIZED",
};

/**
 * Turns an `error` of Better Auth's client into a refusal in the person's language, as an `ActionResult`'s: its `code`, and
 * its text from `AuthErrors`, or from `Errors.codes` for what both have. A request that got no answer is `NO_CONNECTION`,
 * a limit `TOO_MANY_REQUESTS`; an unknown code gets the general text.
 *
 * @example
 * const { error } = await authClient.changePassword(input);
 * if (error) return applyRefusal(form, authRefusal(error), { INVALID_PASSWORD: "currentPassword" });
 */
export function useAuthRefusal() {
    const t = useTranslations("AuthErrors");
    const tErrors = useTranslations("Errors");
    return useCallback(
        ({ code: given, status, statusText }: AuthError): { ok: false; error: string; code?: string } => {
            // `catchAllError` (src/lib/auth/client.ts) names so a request that never got an answer
            if (statusText === "Fetch Error") return { ok: false, error: tErrors("noConnection"), code: "NO_CONNECTION" };
            // The limiter's own answer has no code
            const code = given ? (SAME[given] ?? given) : status === 429 ? "TOO_MANY_REQUESTS" : undefined;
            const own = code as Parameters<typeof t.has>[0];
            const shared = `codes.${code}` as Parameters<typeof tErrors.has>[0];
            const error = code && t.has(own) ? t(own) : tErrors.has(shared) ? tErrors(shared) : tErrors("internal");
            return { ok: false, error, code };
        },
        [t, tErrors],
    );
}
