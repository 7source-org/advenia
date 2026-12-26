"use client";

import { type ReactNode, ViewTransition, useLayoutEffect } from "react";

// The direction is worked out when the new content enters, against what was on screen, and lives on <html>.
// React's transition types are one list for the whole page and can be consumed by another transition that commits first;
// computing direction on commit also stays accurate when several presses are in flight at once.
let asked = false;
let shown: { group: string; id: string } | null = null;
let clearing: ReturnType<typeof setTimeout> | undefined;

/** Says that the next change comes from the app's own arrows or links; the browser's Back does not say it. */
export function askSlide() {
    asked = true;
}

if (typeof window !== "undefined") {
    window.addEventListener("popstate", () => {
        asked = false;
    });
}

type SlideProps = {
    /** Which screen owns this slide: moving across groups never slides */
    group: string;
    /** Ordered key of what is on screen ("YYYY-MM" for months). Higher ids enter from the right ("later"), lower from the left ("earlier"). */
    id: string;
    /** Set false when the layout shows everything at once (e.g. Swaps on a wide screen) */
    enabled?: boolean;
    className?: string;
    children: ReactNode;
};

/**
 * Content that slides in the direction of `id` when `askSlide()` preceded the change.
 * The only module in the app that uses React's `<ViewTransition>`.
 */
export function Slide({ group, id, enabled = true, className, children }: SlideProps) {
    useLayoutEffect(() => {
        const root = document.documentElement;
        const from = shown;
        shown = { group, id };
        if (from?.group === group && from.id === id) return;
        clearTimeout(clearing);
        if (asked && enabled && from?.group === group) {
            root.dataset.move = id < from.id ? "earlier" : "later";
            clearing = setTimeout(() => delete root.dataset.move, 2000);
        } else {
            delete root.dataset.move;
        }
        asked = false;
    }, [group, id, enabled]);

    return (
        <ViewTransition key={id} default="none" enter="slide" exit="slide">
            <div className={className}>{children}</div>
        </ViewTransition>
    );
}
