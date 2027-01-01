"use client";

import { type ReactNode, useRef } from "react";
import { useTranslations } from "next-intl";
import { LoadFailed } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { ReviewedPreviewState } from "./use-reviewed-preview";

/**
 * Shared body for every reviewed preview dialog:
 * - Always-mounted `role="status"` region announcing each result in one short sentence, never the whole list.
 * - Loading text on the first read, and a dimmed previous preview with a status line while replacing it.
 * - Inline `LoadFailed` with "Try again" on read failure, moving focus to the body before the button disappears.
 * - Stale alert when a preview changed before applying, with "Try again" when no replacement preview arrived.
 * - No inner `max-h-* overflow-y-auto` box: the whole `DialogContent` scrolls so keyboard users can reach the end.
 */
export function ReviewedPreviewBody<Target, Preview>({
    state,
    announce,
    onRetry,
    staleReplacedText,
    staleReloadText,
    replacingLabel,
    children,
}: {
    state: ReviewedPreviewState<Target, Preview>;
    announce: (preview: Preview) => string;
    onRetry: () => void;
    staleReplacedText?: string;
    staleReloadText?: string;
    replacingLabel?: string;
    children: (preview: Preview) => ReactNode;
}) {
    const common = useTranslations("Common");
    const bodyRef = useRef<HTMLDivElement>(null);

    const announcement = state.status === "ready" || (state.status === "stale" && state.replaced) ? announce(state.preview) : "";
    const busy = state.status === "reading" || state.status === "applying";

    function retryWithFocus() {
        // The retry button disappears while reading again; keep focus inside the dialog
        bodyRef.current?.focus();
        onRetry();
    }

    return (
        <>
            <p role="status" className="sr-only">
                {announcement}
            </p>
            {state.status === "stale" && (
                <div role="alert" className="space-y-2 rounded-lg bg-secondary p-3 text-base text-secondary-foreground">
                    <p>{state.replaced ? staleReplacedText : staleReloadText}</p>
                    {!state.replaced && (
                        <Button type="button" variant="outline" size="sm" onClick={retryWithFocus}>
                            {common("tryAgain")}
                        </Button>
                    )}
                </div>
            )}
            <div ref={bodyRef} tabIndex={-1} className="space-y-4 outline-none" aria-busy={busy}>
                {state.status === "reading" && state.previous !== undefined ? (
                    <div className="space-y-3">
                        <p className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Spinner />
                            <span>{replacingLabel ?? common("pleaseWait")}</span>
                        </p>
                        <div className="opacity-60 transition-opacity">{children(state.previous)}</div>
                    </div>
                ) : state.status === "reading" ? (
                    <p className="text-sm text-muted-foreground">{common("pleaseWait")}</p>
                ) : state.status === "failed" ? (
                    <LoadFailed failure={state.failure} onRetry={retryWithFocus} />
                ) : state.status === "ready" || state.status === "stale" || state.status === "applying" ? (
                    children(state.preview)
                ) : null}
            </div>
        </>
    );
}
