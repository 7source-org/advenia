"use client";

import { DownloadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { ReportFileFormat } from "@/features/reports/schemas";
import { useReportFile } from "@/hooks/use-report-file";

/** The file name the Report route sent (`Content-Disposition: attachment; filename*=UTF-8''...`). */
function attachmentNameOf(response: Response, fallback: string) {
    const match = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "");
    return match ? decodeURIComponent(match[1]!) : fallback;
}

/** Downloads the Report on screen (or the Assignment history) from its `/api/v1` route; `path` carries its filters and order. */
export function ReportDownload({ path, format, fallbackName }: { path: string; format: ReportFileFormat; fallbackName: string }) {
    const t = useTranslations("Reports.download");
    const requestFile = useReportFile();
    const [busy, setBusy] = useState(false);

    async function download() {
        setBusy(true);
        try {
            const { response, error } = await requestFile(path, format);
            if (!response) {
                toast.error(error ?? t("failed"));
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
