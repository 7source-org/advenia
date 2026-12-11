"use client";

import { DownloadIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { REPORT_MEDIA_TYPES, type ReportFormat } from "@/features/reports/schemas";

/** The file name the Report route sent (`Content-Disposition: attachment; filename*=UTF-8''...`). */
function attachmentNameOf(response: Response, fallback: string) {
    const match = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "");
    return match ? decodeURIComponent(match[1]!) : fallback;
}

/**
 * Downloads the Report on screen (or the Assignment history) through its `/api/v1` route, asking for the format with
 * the `Accept` header (the same contract other systems use; a plain link cannot set it), with the filters and order of
 * the page address.
 */
export function ReportDownload({
    path,
    format,
    fallbackName,
}: {
    path: string;
    format: Exclude<ReportFormat, "json">;
    fallbackName: string;
}) {
    const t = useTranslations("Reports.download");
    const tErrors = useTranslations("Errors");
    const searchParams = useSearchParams();
    const [busy, setBusy] = useState(false);

    async function download() {
        setBusy(true);
        try {
            const response = await fetch(`${path}?${searchParams}`, {
                headers: { Accept: REPORT_MEDIA_TYPES[format] },
            });
            if (!response.ok) {
                const code = ((await response.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
                const key = `codes.${code}` as Parameters<typeof tErrors.has>[0];
                toast.error(response.status === 429 ? t("tooMany") : code && tErrors.has(key) ? tErrors(key) : t("failed"));
                return;
            }
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = attachmentNameOf(response, fallbackName);
            link.click();
            URL.revokeObjectURL(url);
        } catch {
            toast.error(t("failed"));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Button variant="outline" size="sm" onClick={download} disabled={busy} aria-busy={busy}>
            <DownloadIcon />
            {t(format)}
        </Button>
    );
}
