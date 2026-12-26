"use client";

import { useEffect, useRef, useState } from "react";
import { toastFailure } from "@/components/action-failure";
import type { ActionResult } from "@/lib/action";

export type PreviewFailure = { error: string; code?: string };

export type ReviewedPreviewState<Target, Preview> =
    | { status: "idle" }
    | { status: "reading"; target: Target; previous?: Preview }
    | { status: "failed"; target: Target; failure: PreviewFailure }
    | { status: "ready"; target: Target; preview: Preview }
    | { status: "stale"; target: Target; preview: Preview; replaced: boolean }
    | { status: "applying"; target: Target; preview: Preview };

type Refusal = Extract<ActionResult<unknown>, { ok: false }>;

/**
 * One state machine for every Schedule preview dialog (auto-fill, monthly publication, notice board, and candidate search).
 * Holding `target` inside the state makes a preview of another target impossible: changing it discards the preview and any
 * late answer. Closing is allowed while reading and blocked only while applying.
 */
export function useReviewedPreview<Target, Preview, Applied = void>({
    initialTarget,
    read,
    apply,
    stalePreview,
    onApplied,
}: {
    initialTarget: Target;
    read: (target: Target) => Promise<ActionResult<Preview>>;
    apply?: (target: Target, preview: Preview) => Promise<ActionResult<Applied>>;
    stalePreview?: (refusal: Refusal) => Promise<Preview | undefined>;
    onApplied?: (data: Applied) => void;
}) {
    const [state, setState] = useState<ReviewedPreviewState<Target, Preview>>({ status: "idle" });
    const latestRead = useRef(0);
    const applyingRef = useRef(false);

    useEffect(() => {
        const reads = latestRead;
        return () => {
            reads.current++;
        };
    }, []);

    function startRead(target: Target, previous?: Preview) {
        if (applyingRef.current) return;
        const readId = ++latestRead.current;
        setState({ status: "reading", target, previous });
        void (async () => {
            const result = await read(target);
            if (readId !== latestRead.current) return;
            if (result.ok) {
                setState({ status: "ready", target, preview: result.data });
            } else {
                setState({ status: "failed", target, failure: { error: result.error, code: result.code } });
            }
        })();
    }

    function onOpenChange(next: boolean) {
        if (applyingRef.current) return;
        if (!next) {
            latestRead.current++;
            setState({ status: "idle" });
            return;
        }
        startRead(initialTarget);
    }

    function select(nextTarget: Target) {
        startRead(nextTarget);
    }

    function replace(nextTarget: Target) {
        if (applyingRef.current || state.status === "idle") return;
        const previous =
            state.status === "ready" || state.status === "stale" ? state.preview : state.status === "reading" ? state.previous : undefined;
        startRead(nextTarget, previous);
    }

    function retry() {
        if (applyingRef.current) return;
        if (state.status === "failed" || (state.status === "stale" && !state.replaced)) {
            startRead(state.target);
        }
    }

    function confirm() {
        if (!apply || applyingRef.current) return;
        if (state.status !== "ready" && !(state.status === "stale" && state.replaced)) return;
        const { target, preview } = state;
        applyingRef.current = true;
        latestRead.current++;
        setState({ status: "applying", target, preview });
        void (async () => {
            try {
                const result = await apply(target, preview);
                if (result.ok) {
                    setState({ status: "idle" });
                    onApplied?.(result.data);
                    return;
                }
                if (result.code === "SCHEDULE_PREVIEW_STALE") {
                    const updated = stalePreview ? await stalePreview(result) : undefined;
                    if (updated) {
                        setState({ status: "stale", target, preview: updated, replaced: true });
                    } else {
                        setState({ status: "stale", target, preview, replaced: false });
                    }
                    return;
                }
                setState({ status: "ready", target, preview });
                toastFailure(result);
            } finally {
                applyingRef.current = false;
            }
        })();
    }

    const preview = state.status === "ready" || state.status === "stale" || state.status === "applying" ? state.preview : undefined;
    const canApply = state.status === "ready" || (state.status === "stale" && state.replaced);

    return {
        state,
        open: state.status !== "idle",
        target: state.status === "idle" ? initialTarget : state.target,
        preview,
        canApply,
        reading: state.status === "reading",
        replacing: state.status === "reading" && state.previous !== undefined,
        applying: state.status === "applying",
        onOpenChange,
        select,
        replace,
        retry,
        confirm,
    };
}
