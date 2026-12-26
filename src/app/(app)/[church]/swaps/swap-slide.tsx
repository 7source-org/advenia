"use client";

import { type ComponentProps, type ReactNode, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { NavigationLink } from "@/components/layout/link-pending";
import { Slide, askSlide } from "@/components/slide";
import { focusTitle } from "@/lib/focus-section-title";

const WIDE_QUERY = "(width >= 64rem)";

function isWideNow() {
    return typeof window === "undefined" || typeof window.matchMedia !== "function" ? true : window.matchMedia(WIDE_QUERY).matches;
}

function useIsWide() {
    return useSyncExternalStore(
        (notify) => {
            if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
            const media = window.matchMedia(WIDE_QUERY);
            media.addEventListener("change", notify);
            return () => media.removeEventListener("change", notify);
        },
        isWideNow,
        () => true,
    );
}

type PendingFocus = { target: "detail" } | { target: "list"; swapId: string | null };
let pendingFocus: PendingFocus | null = null;
let savedListScroll: { swapId: string; y: number } | null = null;

if (typeof window !== "undefined") {
    window.addEventListener("popstate", () => {
        pendingFocus = null;
        savedListScroll = null;
    });
}

/**
 * Wraps the Swaps queue so that on a phone (`< lg`) opening a request slides from the right and "Back to requests"
 * slides from the left, restoring the list's scroll position and moving focus to the title or back to the item.
 * On a wide screen both panes stay visible side-by-side and nothing slides.
 */
export function SwapSlide({ requested, children }: { requested: boolean; children: ReactNode }) {
    const isWide = useIsWide();
    const container = useRef<HTMLDivElement>(null);

    useEffect(
        () => () => {
            pendingFocus = null;
            savedListScroll = null;
        },
        [],
    );

    useLayoutEffect(() => {
        if (isWide || !pendingFocus) return;
        if (requested && pendingFocus.target === "detail") {
            pendingFocus = null;
            focusTitle(document.getElementById("swap-title"));
            return;
        }
        if (!requested && pendingFocus.target === "list") {
            const { swapId } = pendingFocus;
            pendingFocus = null;
            const scroll = savedListScroll;
            savedListScroll = null;
            window.scrollTo(0, scroll?.y ?? 0);
            const item = swapId
                ? Array.from(container.current?.querySelectorAll<HTMLElement>("[data-swap-id]") ?? []).find(
                      (el) => el.dataset.swapId === swapId,
                  )
                : null;
            if (item) {
                item.focus({ preventScroll: scroll !== null && scroll.swapId === swapId });
            } else {
                focusTitle(document.getElementById("swap-requests"));
            }
        }
    }, [isWide, requested]);

    return (
        <div ref={container}>
            <Slide group="swaps" id={isWide || !requested ? "1-list" : "2-detail"} enabled={!isWide} className="space-y-6">
                {children}
            </Slide>
        </div>
    );
}

type LinkProps = Omit<ComponentProps<typeof NavigationLink>, "prefetch" | "onNavigate">;

/** Opens a request from the Swaps list, asking for a forward slide and saving scroll on a phone. */
export function SwapItemLink({ swapId, ...props }: LinkProps & { swapId: string }) {
    return (
        <NavigationLink
            {...props}
            prefetch={false}
            data-swap-id={swapId}
            onNavigate={() => {
                if (isWideNow()) return;
                savedListScroll = { swapId, y: window.scrollY };
                pendingFocus = { target: "detail" };
                askSlide();
            }}
        />
    );
}

/** Returns from a request to the Swaps list on a phone, asking for a back slide and keeping the list's scroll. */
export function SwapBackLink({ requestId, ...props }: LinkProps & { requestId: string | null }) {
    return (
        <NavigationLink
            {...props}
            prefetch={false}
            scroll={false}
            onNavigate={() => {
                if (isWideNow()) return;
                pendingFocus = { target: "list", swapId: requestId };
                askSlide();
            }}
        />
    );
}
