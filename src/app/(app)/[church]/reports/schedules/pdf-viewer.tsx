"use client";

import { ChevronLeftIcon, ChevronRightIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/** Zoom steps, 1 being the page as wide as the viewer. */
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** The largest canvas every browser draws (iOS Safari: 16,777,216 pixels) */
const MAX_CANVAS_PIXELS = 16_000_000;

/** PDF.js, loaded with the first PDF asked for: its legacy build, for phones a few years old. Its worker is this app's own file. */
async function loadPdfJs() {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
    return pdfjs;
}

/**
 * A PDF in the page, one page at a time with page and zoom controls: the same on a phone, whose browser may not show
 * PDFs. The pages are drawn as pictures, so each one's text is also there for screen readers. `label` names it. PDF.js and
 * its worker load while the `file` is on its way; `null` when it was not asked for yet.
 */
export function PdfViewer({ file, label, onError }: { file: Promise<Uint8Array> | null; label: string; onError: () => void }) {
    const t = useTranslations("Reports.preview");
    const tFile = useTranslations("Reports.file");
    const format = useFormatter();
    const frame = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
    const [width, setWidth] = useState(0);
    const [page, setPage] = useState(1);
    const [zoom, setZoom] = useState(1);
    /** The page on the canvas: its number and its text, once drawn */
    const [drawn, setDrawn] = useState<{ page: number; text: string } | null>(null);

    useEffect(() => {
        if (!file) return;
        let closed = false;
        let worker: PDFWorker | undefined;
        let task: PDFDocumentLoadingTask | undefined;
        async function open(asked: Promise<Uint8Array>) {
            const pdfjs = await loadPdfJs();
            if (closed) return;
            // Made here, and not by `getDocument`, so that its file loads before the PDF arrives
            worker = new pdfjs.PDFWorker();
            const data = await asked;
            if (closed) return;
            // PDF.js hands the bytes over to its worker: it gets a copy
            task = pdfjs.getDocument({ data: data.slice(), worker });
            const opened = await task.promise;
            if (!closed) setPdf(opened);
        }
        async function close() {
            // The task says goodbye to the worker: it goes first
            await task?.destroy().catch(() => undefined);
            worker?.destroy();
        }
        open(file).catch(() => {
            if (!closed) onError();
        });
        return () => {
            closed = true;
            void close();
        };
    }, [file, onError]);

    useEffect(() => {
        const element = frame.current;
        if (!element) return;
        let settled: ReturnType<typeof setTimeout> | undefined;
        let current = 0;
        const observer = new ResizeObserver(() => {
            const next = element.clientWidth;
            if (next === 0 || next === current) return;
            clearTimeout(settled);
            if (current === 0) {
                current = next;
                setWidth(next);
                return;
            }
            settled = setTimeout(() => {
                current = next;
                setWidth(next);
            }, 150);
        });
        observer.observe(element);
        return () => {
            clearTimeout(settled);
            observer.disconnect();
        };
    }, []);

    useEffect(() => {
        const target = canvas.current;
        if (!pdf || !target || width === 0) return;
        let stale = false;
        let cancel: (() => void) | undefined;
        async function draw(document: PDFDocumentProxy, element: HTMLCanvasElement) {
            const content = await document.getPage(page);
            if (stale) return;
            const natural = content.getViewport({ scale: 1 });
            const cssWidth = width * zoom;
            const cssHeight = (cssWidth / natural.width) * natural.height;
            // Sharp on dense screens, within what the browser can draw
            const density = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (cssWidth * cssHeight)));
            const viewport = content.getViewport({ scale: (cssWidth / natural.width) * density });
            element.width = Math.floor(viewport.width);
            element.height = Math.floor(viewport.height);
            element.style.width = `${cssWidth}px`;
            element.style.height = `${cssHeight}px`;
            const task = content.render({ canvas: element, viewport });
            cancel = () => task.cancel();
            await task.promise;
            const { items } = await content.getTextContent();
            const text = items.map((item) => ("str" in item ? item.str : "")).join(" ");
            if (!stale) setDrawn({ page, text });
        }
        draw(pdf, target).catch(() => {
            // A drawing cancelled for a newer one rejects too
            if (!stale) onError();
        });
        return () => {
            stale = true;
            cancel?.();
        };
    }, [pdf, page, zoom, width, onError]);

    const pages = pdf?.numPages ?? 0;
    const step = ZOOMS.indexOf(zoom);

    function turnTo(next: number) {
        setPage(next);
        frame.current?.scrollTo({ top: 0 });
    }

    return (
        <div className="flex flex-col overflow-hidden rounded-xl border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b p-2">
                <div className="flex items-center gap-1">
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("previousPage")}
                        disabled={page <= 1}
                        onClick={() => turnTo(page - 1)}>
                        <ChevronLeftIcon />
                    </Button>
                    <span role="status" className="text-base tabular-nums">
                        {pages ? tFile("page", { page, pages }) : t("loading")}
                    </span>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("nextPage")}
                        disabled={page >= pages}
                        onClick={() => turnTo(page + 1)}>
                        <ChevronRightIcon />
                    </Button>
                </div>
                <div className="flex items-center gap-1">
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("zoomOut")}
                        disabled={step <= 0}
                        onClick={() => setZoom(ZOOMS[step - 1]!)}>
                        <ZoomOutIcon />
                    </Button>
                    <span aria-live="polite" className="min-w-12 text-center text-base tabular-nums">
                        {format.number(zoom, { style: "percent" })}
                    </span>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("zoomIn")}
                        disabled={step >= ZOOMS.length - 1}
                        onClick={() => setZoom(ZOOMS[step + 1]!)}>
                        <ZoomInIcon />
                    </Button>
                </div>
            </div>
            <div
                ref={frame}
                role="region"
                aria-label={label}
                aria-busy={drawn?.page !== page}
                // Scrolls a zoomed page: reachable by keyboard
                tabIndex={0}
                className="relative h-[75vh] overflow-auto bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset">
                <canvas ref={canvas} aria-hidden="true" className="mx-auto block" />
                <p className="sr-only">{drawn?.page === page ? drawn.text : ""}</p>
            </div>
        </div>
    );
}
