"use client";

import { useTranslations } from "next-intl";
import { FileDownload } from "@/components/file-download";
import type { ReportFileFormat } from "@/features/reports/schemas";

/** Downloads the Report on screen, or the Assignment history, from its `/api/v1` route; `path` carries its filters and order. */
export function ReportDownload({ path, format, fallbackName }: { path: string; format: ReportFileFormat; fallbackName: string }) {
    const t = useTranslations("Reports.download");
    return (
        <FileDownload
            path={path}
            format={format}
            fallbackName={fallbackName}
            texts={{ label: t(format), failed: t("failed"), tooMany: t("tooMany") }}
        />
    );
}
