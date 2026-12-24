"use client";

import { type ReactNode, startTransition, useEffect, useRef, useState } from "react";
import { LoadFailed } from "@/components/empty-state";
import { useServerAction } from "@/hooks/use-server-action";

type OnDemandProps<Code> = {
    /** `() => import("./form")`, defined outside the component */
    load: () => Promise<Code>;
    /** In the place of what arrives, and about its size */
    fallback: ReactNode;
    /** Give the focus to the first field on arrival, unless the person already went elsewhere: a dialog's form */
    takesFocus?: boolean;
    children: (code: Code) => ReactNode;
};

const FIRST = ["button", "input:not([type=file], [type=hidden])", "select", "textarea", "[tabindex='0']"]
    .map((control) => `${control}:not(:disabled, [tabindex='-1'], [aria-hidden=true])`)
    .join(", ");

/**
 * What few people open, whose code does not come with the page. The fallback is painted first, even when the code is already
 * here, so the click answers at once; what arrives is then drawn without blocking the page. A load that fails says so in its
 * place, with "Try again", which `next/dynamic` can't do: it keeps the failure.
 *
 * @example
 * const loadForm = () => import("./edit-person-form");
 *
 * <FormDialog trigger={<Button {...preloadOnApproach(loadForm)}>{t("edit")}</Button>}>
 *     <OnDemand load={loadForm} fallback={<FormSkeleton fields={3} />} takesFocus>
 *         {({ EditPersonForm }) => <EditPersonForm person={person} />}
 *     </OnDemand>
 * </FormDialog>
 */
export function OnDemand<Code extends object>({ load, fallback, takesFocus = false, children }: OnDemandProps<Code>) {
    const call = useServerAction();
    const place = useRef<HTMLDivElement>(null);
    const [code, setCode] = useState<Code>();
    const [failure, setFailure] = useState<{ error: string; code?: string }>();
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let wanted = true;
        void call(async () => ({ ok: true as const, data: await load() })).then((result) => {
            if (!wanted) return;
            if (result.ok) startTransition(() => setCode(result.data));
            else setFailure(result);
        });
        return () => {
            wanted = false;
        };
    }, [call, load, attempt]);

    useEffect(() => {
        const here = place.current;
        if (!code || !takesFocus || !here) return;
        const focused = document.activeElement;
        // Where the opening dialog leaves it when there is nothing else. On a touch screen the dialog itself has it, and keeps it:
        // the keyboard doesn't open by itself
        const waiting = !focused || focused === document.body || focused === here || focused.matches("[data-slot=dialog-close]");
        if (waiting) here.querySelector<HTMLElement>(FIRST)?.focus();
    }, [code, takesFocus]);

    function retry() {
        // The button goes away
        place.current?.focus();
        setFailure(undefined);
        setAttempt((count) => count + 1);
    }

    return (
        <div ref={place} tabIndex={code ? undefined : -1} aria-busy={!code && !failure} className="outline-none">
            {code ? children(code) : failure ? <LoadFailed failure={failure} onRetry={retry} /> : fallback}
        </div>
    );
}

/** Starts loading as the person approaches the button that opens it. A failure is told only once they ask for it. */
export function preloadOnApproach(load: () => Promise<unknown>) {
    const start = () => void load().catch(() => undefined);
    return { onPointerEnter: start, onFocus: start };
}
