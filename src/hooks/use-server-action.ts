import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import type { ActionResult } from "@/lib/action";

type Refusal = Extract<ActionResult, { ok: false }>;

/**
 * What each browser says of a request that got no answer, or lost it halfway ("Connection closed." is React's, "Failed to
 * load chunk" is of code loaded on demand).
 */
const LOST = /fetch|network|load failed|load chunk|connection/i;

/**
 * How the browser calls Server Actions. A call that never gets an answer becomes an ordinary refusal, with its text and a
 * `code` (`NO_CONNECTION`, `APP_UPDATED`), so the page and what was typed stay. Next.js redirects and not-found errors
 * pass through. Nothing is ever sent again: the action may have arrived, and only the person knows whether to repeat it.
 *
 * Show the refusal with `toastFailure` or `ActionFailure` (`src/components/action-failure.tsx`), which add its remedy.
 *
 * @example
 * const call = useServerAction();
 * const result = await call(acceptSwapAction, churchId, id);
 */
export function useServerAction() {
    const t = useTranslations("Errors");
    return useCallback(
        async <Args extends unknown[], Result extends { ok: boolean }>(
            action: (...args: Args) => Promise<Result>,
            ...args: Args
        ): Promise<Result | Refusal> => {
            try {
                return await action(...args);
            } catch (error) {
                unstable_rethrow(error);
                if (unstable_isUnrecognizedActionError(error)) return { ok: false, error: t("appUpdated"), code: "APP_UPDATED" };
                if (!navigator.onLine || (error instanceof Error && LOST.test(error.message))) {
                    return { ok: false, error: t("noConnection"), code: "NO_CONNECTION" };
                }
                // eslint-disable-next-line no-console -- in the browser there is no server logger, and this one is a defect
                console.error(error);
                return { ok: false, error: t("internal") };
            }
        },
        [t],
    );
}
