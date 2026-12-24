import { useLayoutEffect, useRef, useState } from "react";

type Actions = Record<string, (...args: never[]) => unknown>;

/**
 * The same functions for as long as the component lives, each running its latest version: what receives them does not
 * render again because of them, nor needs them as a dependency. For events and what follows them, never while rendering.
 */
export function useStableActions<T extends Actions>(actions: T): T {
    const latest = useRef(actions);
    useLayoutEffect(() => void (latest.current = actions));
    const [stable] = useState(() => {
        const call =
            (name: string) =>
            (...args: never[]) =>
                latest.current[name]!(...args);
        return Object.fromEntries(Object.keys(actions).map((name) => [name, call(name)])) as T;
    });
    return stable;
}
