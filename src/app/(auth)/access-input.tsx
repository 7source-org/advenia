"use client";

import { type ComponentProps, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { Input } from "@/components/ui/input";

const never = () => () => {};

/**
 * Whether this form is interactive in the browser. A submit button stays disabled until then so pressing it or Enter
 * does not send a native POST to the page's own address and reload it empty.
 */
export function useHydrated() {
    return useSyncExternalStore(
        never,
        () => true,
        () => false,
    );
}

type AccessInputProps = Omit<ComponentProps<typeof Input>, "value" | "defaultValue" | "onChange"> & {
    value: string;
    onValueChange: (value: string) => void;
};

/**
 * An `Input` that keeps what was typed, or filled in by a password manager, before the page was interactive. React leaves that
 * text on the screen when it hydrates but tells no one, so the form would hold an empty value and erase the text at its next render.
 */
export function AccessInput({ ref, value, onValueChange, ...props }: AccessInputProps) {
    const input = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => input.current!);

    // Read before anything renders again, and told once the form listens: React Hook Form starts to in its own layout effects
    const early = useRef("");
    useLayoutEffect(() => {
        early.current = input.current?.value ?? "";
    }, []);
    const tellEarlyText = useEffectEvent(() => {
        if (early.current && early.current !== value) onValueChange(early.current);
    });
    useEffect(() => tellEarlyText(), []);

    return <Input {...props} ref={input} value={value} onChange={(event) => onValueChange(event.target.value)} />;
}
