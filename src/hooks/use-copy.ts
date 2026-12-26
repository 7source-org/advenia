"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type CopyStatus = "idle" | "copied" | "failed";

/** Selects the text inside an input, textarea, or any element so the person can copy it by hand. */
export function selectElementText(element: HTMLElement | null) {
    if (!element) return;
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        element.focus();
        element.select();
        return;
    }
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
}

/** Copies rich formats (such as HTML and plain text together) to the clipboard. Returns `false` if unavailable or refused. */
export async function copyFormats(formats: Record<string, string>): Promise<boolean> {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard?.write || typeof ClipboardItem === "undefined") return false;
    try {
        const blobs = Object.entries(formats).map(([type, text]) => [type, new Blob([text], { type })]);
        await clipboard.write([new ClipboardItem(Object.fromEntries(blobs))]);
        return true;
    } catch {
        return false;
    }
}

async function writeText(text: string): Promise<boolean> {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) return false;
    try {
        await clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

/**
 * Starts the clipboard write synchronously inside the click gesture (Safari rejects writes started after an `await`).
 * Falls back to `writeText` when `ClipboardItem` or `clipboard.write` is not available.
 */
function writePromise(textPromise: Promise<string>): Promise<boolean> {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard) {
        return textPromise.then(
            () => false,
            () => false,
        );
    }
    if (typeof clipboard.write === "function" && typeof ClipboardItem !== "undefined") {
        // Must be called synchronously inside the user gesture before any `await`
        const blobPromise = textPromise.then((text) => new Blob([text], { type: "text/plain" }));
        const writeAttempt = clipboard.write([new ClipboardItem({ "text/plain": blobPromise })]);
        return writeAttempt.then(
            () => true,
            async () => {
                if (typeof clipboard.writeText !== "function") return false;
                try {
                    const text = await textPromise;
                    await clipboard.writeText(text);
                    return true;
                } catch {
                    return false;
                }
            },
        );
    }
    if (typeof clipboard.writeText === "function") {
        return textPromise.then(
            (text) => writeText(text),
            () => false,
        );
    }
    return textPromise.then(
        () => false,
        () => false,
    );
}

/**
 * Copies text to the clipboard, returning to "idle" after a moment on success.
 * When copying fails or the page has no HTTPS, selects `target` (when given) and marks `failed` so the UI can tell the
 * person how to copy by hand.
 */
export function useCopy(options?: { resetAfterMs?: number }) {
    const resetAfterMs = options?.resetAfterMs ?? 2000;
    const [status, setStatus] = useState<CopyStatus>("idle");
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const attemptRef = useRef(0);

    const clearTimer = useCallback(() => {
        if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    useEffect(() => clearTimer, [clearTimer]);

    const reset = useCallback(() => {
        attemptRef.current += 1;
        clearTimer();
        setStatus("idle");
    }, [clearTimer]);

    const copy = useCallback(
        (source: string | Promise<string>, target?: HTMLElement | null): Promise<boolean> => {
            const attempt = ++attemptRef.current;
            clearTimer();
            const write = typeof source === "string" ? writeText(source) : writePromise(source);
            return write.then((ok) => {
                if (attempt !== attemptRef.current) return ok;
                if (ok) {
                    setStatus("copied");
                    timerRef.current = setTimeout(() => {
                        timerRef.current = null;
                        setStatus("idle");
                    }, resetAfterMs);
                } else {
                    selectElementText(target ?? null);
                    setStatus("failed");
                }
                return ok;
            });
        },
        [clearTimer, resetAfterMs],
    );

    return {
        status,
        copied: status === "copied",
        failed: status === "failed",
        copy,
        reset,
    };
}
