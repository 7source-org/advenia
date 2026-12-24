import { type RefObject, useEffectEvent, useLayoutEffect } from "react";

/** Focuses `target` unless the focus is already somewhere: when the element that has it goes away, the browser drops it. */
export function focusIfLost(target: HTMLElement | null | undefined) {
    const focused = document.activeElement;
    if (!focused || focused === document.body) target?.focus();
}

/**
 * Keeps a keyboard or screen reader user's place when what they are on goes away because of what they did there: call it in
 * the component that goes, with its element in `region`, and say what takes the focus. `next` runs once the change is on
 * screen, so it may name something that only then appears.
 */
export function useFocusWhenGone(region: RefObject<HTMLElement | null>, next: () => HTMLElement | null | undefined) {
    const latest = useEffectEvent(() => next());
    useLayoutEffect(
        () => () => {
            // It runs before the element leaves the page, and its ref with it: afterwards nothing tells that the focus was in
            // it. Read now, because what is in a dialog mounts later than this component.
            if (region.current?.contains(document.activeElement)) queueMicrotask(() => focusIfLost(latest()));
        },
        [region],
    );
}
