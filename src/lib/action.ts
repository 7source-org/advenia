import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { ApiError, INTERNAL_FAILURE } from "@/lib/api/errors";
import { getLogger } from "@/lib/logger";
import { type RateLimitOptions, consumeRateLimit, getClientIp } from "@/lib/rate-limit";

/** Default limit per user (or IP when signed out) across all Server Actions — the API has its own (apiHandler). */
export const ACTION_RATE_LIMIT: RateLimitOptions = { points: 60, duration: 60 };

type ActionOptions = {
    /**
     * Stricter limit for one action (e.g. `{ points: 5, duration: 60, scope: "export" }`), or false to disable.
     * Operations that are expensive through the API too (sending e-mails...) limit themselves in the service.
     */
    rateLimit?: (RateLimitOptions & { scope?: string }) | false;
};

/** Server Actions are public endpoints (POST to the page): limit them like the API, per user or IP. */
async function consumeActionLimit({ scope = "all", ...options }: RateLimitOptions & { scope?: string }) {
    const { getSession } = await import("@/lib/auth");
    const session = await getSession();
    const who = session ? `user:${session.user.id}` : `ip:${getClientIp(new Request("http://x", { headers: await headers() }))}`;
    await consumeRateLimit(`action:${scope}:${who}`, options);
}

/** Standard return value of every Server Action — the form decides what to show based on it. */
export type ActionResult<T = void> =
    | { ok: true; data: T }
    | {
          ok: false;
          error: string;
          fieldErrors?: Record<string, string[] | undefined>;
          /** The service's error code and details (an `ApiError`'s), for forms that show more than the message */
          code?: string;
          details?: unknown;
      };

/** The redirect of `requireSession`, by Next's digest: `NEXT_REDIRECT;<type>;<url>;<status>;`. */
const isSignInRedirect = (error: unknown) =>
    error instanceof Error && "digest" in error && /^NEXT_REDIRECT;[^;]*;\/sign-in;/.test(String(error.digest));

/**
 * What a person reads of a service's error. Services write English messages (API contract): the UI shows
 * `Errors.codes.<code>` when it is translated.
 */
export async function errorText({ code, message }: { code: string; message: string }): Promise<string> {
    const t = await getTranslations("Errors");
    if (code === INTERNAL_FAILURE.code) return t("internal");
    const key = `codes.${code}` as Parameters<typeof t.has>[0];
    return t.has(key) ? t(key) : message;
}

/**
 * Runs the body of a Server Action, converting errors into the standard ActionResult:
 * ZodError → per-field errors, ApiError → translated `Errors.codes.<code>` (or its English message),
 * expired session → `UNAUTHORIZED`, anything else → generic message + log. Messages come from the "Errors" namespace
 * (user's language).
 *
 * @example
 * // Server Actions are thin adapters over the feature service (the API route calls the same service)
 * export async function saveDocumentAction(input: DocumentInput) {
 *     return runAction(async () => {
 *         const actor = await requireActor();
 *         const data = documentSchema(await getTranslations("Validation")).parse(input);
 *         return saveDocument(actor, data);
 *     });
 * }
 */
export async function runAction<T>(fn: () => Promise<T>, options: ActionOptions = {}): Promise<ActionResult<T>> {
    try {
        if (options.rateLimit !== false) await consumeActionLimit(options.rateLimit ?? ACTION_RATE_LIMIT);
        return { ok: true, data: await fn() };
    } catch (thrown) {
        // A page sends whoever is signed out to sign in (`requireSession`); an action answers, so what was typed stays
        const error = isSignInRedirect(thrown) ? ApiError.unauthorized() : thrown;
        // Next's redirect()/notFound() work by throwing — they must propagate
        if (error instanceof Error && "digest" in error && String(error.digest).startsWith("NEXT_")) {
            throw error;
        }
        const t = await getTranslations("Errors");
        if (error instanceof ApiError) {
            return { ok: false, error: await errorText(error), code: error.code, details: error.details };
        }
        if (error instanceof z.ZodError) {
            return { ok: false, error: t("invalidData"), fieldErrors: z.flattenError(error).fieldErrors };
        }
        (await getLogger()).error({ err: error }, "server action failed");
        return { ok: false, error: t("internal") };
    }
}
