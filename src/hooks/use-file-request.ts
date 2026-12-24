import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { REPORT_MEDIA_TYPES, type ReportFileFormat } from "@/features/reports/constants";

/**
 * Asks a `/api/v1` route (with its query) for what it serves as a file, a Report unless told otherwise, the format by the `Accept` header: the same contract
 * other systems use, which a plain link cannot set. A refusal comes back as its translated message, `null` when it has
 * none. `tooMany`: what to say instead of "too many Reports" where the file is not one.
 */
export function useFileRequest(tooMany?: string) {
    const t = useTranslations("Reports.download");
    const tErrors = useTranslations("Errors");

    return useCallback(
        async (
            path: string,
            format: ReportFileFormat,
            signal?: AbortSignal,
        ): Promise<{ response: Response; error?: never } | { response?: never; error: string | null }> => {
            const response = await fetch(path, { headers: { Accept: REPORT_MEDIA_TYPES[format] }, signal });
            if (response.ok) return { response };
            if (response.status === 429) return { error: tooMany ?? t("tooMany") };
            const code = ((await response.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
            const key = `codes.${code}` as Parameters<typeof tErrors.has>[0];
            return { error: code && tErrors.has(key) ? tErrors(key) : null };
        },
        [t, tErrors, tooMany],
    );
}
