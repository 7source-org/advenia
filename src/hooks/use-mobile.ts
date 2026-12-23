import { useSyncExternalStore } from "react";

const MOBILE_BREAKPOINT = 768;
const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

// Adjusted from the shadcn-generated hook: useSyncExternalStore instead of setState inside useEffect
// (react-hooks/set-state-in-effect rule). When running `shadcn add --overwrite`, keep this version.
function subscribe(onChange: () => void) {
    const mql = window.matchMedia(QUERY);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
}

/** Whether the screen is a phone's right now, for event handlers: while the page hydrates the hook still says it is not. */
export const isMobileNow = () => window.matchMedia(QUERY).matches;

export function useIsMobile() {
    return useSyncExternalStore(
        subscribe,
        isMobileNow,
        () => false, // server: assume desktop
    );
}
