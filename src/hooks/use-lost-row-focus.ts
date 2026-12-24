import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { focusSectionTitle } from "@/lib/focus-section-title";

/** Where Base UI puts dialogs and menus. A small thing opened from a row is still about that row. */
const PORTAL = "[data-base-ui-portal]";

/** The dialog or menu `element` is in, unless the table is in it too. */
function portalOf(element: Element | null, table: Element | null) {
    const portal = element?.closest(PORTAL);
    return portal && !portal.contains(table) ? portal : null;
}

/**
 * Keeps a keyboard or screen reader user's place when the row they were on goes away (deleted, or no longer in the
 * filter): the focus moves to the section's title. While a dialog holds the focus, it waits for it to close: the button
 * that opened it is the one that is gone. The rows carry their id in `data-row`.
 */
export function useLostRowFocus(container: RefObject<HTMLElement | null>, rows: { id: string }[]) {
    /** The row last focused or pressed, also while its dialog or menu is open */
    const current = useRef<string | null>(null);
    const stopWaiting = useRef<() => void>(undefined);

    useEffect(() => {
        const track = ({ target }: Event) => {
            if (!(target instanceof Element)) return;
            const row = container.current?.contains(target) ? target.closest<HTMLElement>("[data-row]") : null;
            if (row) current.current = row.dataset.row!;
            else if (!portalOf(target, container.current)) current.current = null;
        };
        // Pressed too: Safari does not focus a button that is clicked
        document.addEventListener("focusin", track);
        document.addEventListener("pointerdown", track);
        return () => {
            document.removeEventListener("focusin", track);
            document.removeEventListener("pointerdown", track);
            stopWaiting.current?.();
        };
    }, [container]);

    // Before the browser or a closing dialog gives the focus to something else
    useLayoutEffect(() => {
        const table = container.current;
        if (!table || current.current === null || rows.some(({ id }) => id === current.current)) return;
        current.current = null;

        const settle = () => {
            const portal = portalOf(document.activeElement, table);
            if (!portal) return focusSectionTitle(table);
            const observer = new MutationObserver(() => {
                if (portal.isConnected) return;
                observer.disconnect();
                soon();
            });
            observer.observe(document.body, { childList: true, subtree: true });
            stopWaiting.current = () => observer.disconnect();
        };
        // After the dialog has tried to give the focus back
        const soon = () => {
            const frame = requestAnimationFrame(settle);
            stopWaiting.current = () => cancelAnimationFrame(frame);
        };

        const focused = document.activeElement;
        if (!focused || focused === document.body || portalOf(focused, table)) soon();
    }, [container, rows]);
}
