import { type ReactNode, startTransition, use, useEffect, useState } from "react";

let open: ((page: Promise<void>) => void) | undefined;

/** Goes around what a test renders: the page that stays on the screen while the next one is on its way. */
export function CurrentPage({ children }: { children: ReactNode }) {
    const [next, setNext] = useState<Promise<void>>();
    useEffect(() => {
        open = setNext;
    }, []);
    if (next) use(next);
    return children;
}

/**
 * A navigation whose answer has not arrived, for a mocked `useRouter`. As in Next.js, it is a transition that waits for the
 * server, so what waits with it (`useTransition`) is still pending; a plain mock would end at once.
 */
export function nextPageOnItsWay() {
    startTransition(() => open?.(new Promise(() => undefined)));
}
