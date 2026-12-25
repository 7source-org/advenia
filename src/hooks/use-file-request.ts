import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { readFailure } from "@/lib/api/browser";
import { REPORT_MEDIA_TYPES, type ReportFormat } from "@/features/reports/constants";

/** What to say after too many requests: a text, or one made with the seconds the route says to wait */
export type TooMany = string | ((seconds: number) => string);

/** When the route does not say how long */
const WAIT_SECONDS = 60;

/**
 * Asks a `/api/v1` route (with its query) for what it serves as a file, the format by the `Accept` header: the same contract
 * other systems use, which a plain link cannot set. A refusal comes back as its translated message, `null` when it has
 * none.
 */
export function useFileRequest(tooMany: TooMany) {
    const tErrors = useTranslations("Errors");

    return useCallback(
        async (
            path: string,
            format: ReportFormat,
            signal?: AbortSignal,
        ): Promise<{ response: Response; error?: never } | { response?: never; error: string | null }> => {
            const response = await fetch(path, { headers: { Accept: REPORT_MEDIA_TYPES[format] }, signal });
            if (response.ok) return { response };
            if (response.status === 429) {
                const seconds = Number(response.headers.get("Retry-After")) || WAIT_SECONDS;
                return { error: typeof tooMany === "string" ? tooMany : tooMany(seconds) };
            }
            const { code } = await readFailure(response);
            const key = `codes.${code}` as Parameters<typeof tErrors.has>[0];
            return { error: tErrors.has(key) ? tErrors(key) : null };
        },
        [tErrors, tooMany],
    );
}
