"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoadFailed } from "@/components/empty-state";
import { useFileRequest } from "@/hooks/use-file-request";
import { PdfViewer } from "./pdf-viewer";

/**
 * Schedules per period on screen: its PDF, asked of the Report's `/api/v1` route (`path` carries the filters) once per
 * address, as a download is, and again by "Try again". Keyed by its path, so other filters start over.
 */
export function SchedulesPreview({ path }: { path: string }) {
    const t = useTranslations("Reports.preview");
    const requestFile = useFileRequest(useTranslations("Reports.download")("tooMany"));
    const place = useRef<HTMLDivElement>(null);
    const [attempt, setAttempt] = useState(0);
    const [file, setFile] = useState<Promise<Uint8Array> | null>(null);
    const [error, setError] = useState<string | null>(null);
    // The first reason stays: a refused request also leaves the viewer without its file
    const fail = useCallback((reason: string) => setError((current) => current ?? reason), []);
    const failed = useCallback(() => fail(t("failed")), [fail, t]);

    useEffect(() => {
        const request = new AbortController();
        async function load() {
            const { response, error: refusal } = await requestFile(path, "pdf", request.signal);
            if (!response) {
                if (refusal) fail(refusal);
                throw new Error("The Report was refused");
            }
            return new Uint8Array(await response.arrayBuffer());
        }
        const asked = load();
        asked.catch(() => {
            if (!request.signal.aborted) failed();
        });
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the request starts here, and the viewer loads beside it
        setFile(asked);
        return () => request.abort();
    }, [path, attempt, requestFile, fail, failed]);

    function retry() {
        // The button goes away
        place.current?.focus();
        setFile(null);
        setError(null);
        setAttempt((count) => count + 1);
    }

    return (
        <div ref={place} tabIndex={-1} className="outline-none">
            {error === null ? (
                <PdfViewer file={file} label={t("pages")} onError={failed} />
            ) : (
                <LoadFailed failure={{ error }} onRetry={retry} />
            )}
        </div>
    );
}
