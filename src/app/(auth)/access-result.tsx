"use client";

import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";
import { AccessCard } from "./access-card";

/** For what appears in answer to something the person did: it takes the focus, which also reads it aloud, once. */
function useFocusOnArrival<T extends HTMLElement>() {
    const arrived = useRef<T>(null);
    useEffect(() => arrived.current?.focus(), []);
    return arrived;
}

/**
 * What an answer led to, in the place of the content that asked for it: the title says the result and takes the focus. Not
 * for a page that opens with the result already there, which is an `AccessCard`.
 */
export function AccessResult(props: Omit<ComponentProps<typeof AccessCard>, "titleRef">) {
    return <AccessCard titleRef={useFocusOnArrival<HTMLHeadingElement>()} {...props} />;
}

/**
 * Beside the buttons of a page whose content changed before the answer arrived, once the page shows the new one: what changed,
 * and that nothing was sent. The focus comes to it, out of the button, so nobody answers again without reading. Give it a
 * `key` that changes with each refusal.
 */
export function ContentChanged({ children }: { children: ReactNode }) {
    return (
        <div
            ref={useFocusOnArrival<HTMLDivElement>()}
            tabIndex={-1}
            className="flex flex-col gap-2 rounded-md border border-primary bg-secondary p-3 text-base outline-none">
            {children}
        </div>
    );
}
