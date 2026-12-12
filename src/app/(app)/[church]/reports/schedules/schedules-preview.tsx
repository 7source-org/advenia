"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { PdfViewer } from "@/components/pdf-viewer";
import { Skeleton } from "@/components/ui/skeleton";
import { useReportFile } from "@/hooks/use-report-file";
import { ReportError } from "../report-error";

/**
 * Schedules per period on screen: its PDF, asked of the Report's `/api/v1` route (`path` carries the filters) once per
 * address, as a download is. Keyed by its path, so other filters start over.
 */
export function SchedulesPreview({ path }: { path: string }) {
    const t = useTranslations("Reports.preview");
    const requestFile = useReportFile();
    const [file, setFile] = useState<Uint8Array | null>(null);
    const [error, setError] = useState<string | null>(null);
    const failed = useCallback(() => setError(t("failed")), [t]);

    useEffect(() => {
        const request = new AbortController();
        async function load() {
            const { response, error: refusal } = await requestFile(path, "pdf", request.signal);
            if (!response) {
                setError(refusal ?? t("failed"));
                return;
            }
            setFile(new Uint8Array(await response.arrayBuffer()));
        }
        load().catch(() => {
            if (!request.signal.aborted) failed();
        });
        return () => request.abort();
    }, [path, requestFile, failed, t]);

    if (error !== null) return <ReportError message={error} />;
    if (!file) {
        return (
            <div aria-busy="true">
                <p role="status" className="sr-only">
                    {t("loading")}
                </p>
                <Skeleton className="h-[75vh] w-full rounded-xl" />
            </div>
        );
    }
    return <PdfViewer file={file} label={t("pages")} onError={failed} />;
}
