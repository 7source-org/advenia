"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

type Leave = () => void;
/** A form with something to lose */
type Guard = {
    /** Asks, then follows the link */
    ask: (link: HTMLAnchorElement) => void;
    /** It loses nothing when only the address's query changes */
    staysOnPage: boolean;
};

/** The forms with something to lose, the latest last: that one asks, once for all of them */
const guards = new Set<Guard>();
/** The answer was "Discard": the link's own click goes through */
let following = false;

const FIELDS = "input, textarea, select, [contenteditable=true], [role=combobox], [role=checkbox], [role=radio], [role=switch]";

/** The link a click is about to follow away from this address, in this tab. */
function leavingLink(event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return null;
    const { origin, pathname, search } = new URL(link.href, window.location.href);
    // The browser asks by itself before another site; a file of the API leaves the page where it is
    if (origin !== window.location.origin || pathname.startsWith("/api/")) return null;
    return pathname === window.location.pathname && search === window.location.search ? null : link;
}

/** Before the link's own handlers: Next.js would already be navigating, and a menu closing. */
function onClick(event: MouseEvent) {
    const link = following ? null : leavingLink(event);
    if (!link) return;
    const samePage = new URL(link.href).pathname === window.location.pathname;
    const guard = [...guards].filter(({ staysOnPage }) => !(samePage && staysOnPage)).at(-1);
    if (!guard) return;
    event.preventDefault();
    event.stopPropagation();
    guard.ask(link);
}

const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();

/** Listens only while there is something to lose: `beforeunload` keeps a page out of the browser's back cache. */
function protect(guard: Guard) {
    if (guards.size === 0) {
        window.addEventListener("click", onClick, true);
        window.addEventListener("beforeunload", onBeforeUnload);
    }
    guards.add(guard);
    return () => {
        guards.delete(guard);
        if (guards.size > 0) return;
        window.removeEventListener("click", onClick, true);
        window.removeEventListener("beforeunload", onBeforeUnload);
    };
}

/**
 * Asks "Discard the changes?" whenever what was typed would be lost. While `dirty`, a link of the app and closing or
 * reloading the tab ask by themselves; anything else that discards goes through `ask`, which runs it at once when there is
 * nothing to lose. The browser's Back does not ask: Next.js has no reliable way to block it.
 *
 * A form that a page keeps mounted passes `staysOnPage`: a filter, a tab or another page of a list beside it, whose links change
 * only the query, lose nothing and do not ask.
 *
 * Render `question` always, inside the form's own dialog when it has one (`FormDialog` already does all this).
 *
 * @example
 * const { ask, question } = useUnsavedChanges(form.formState.isDirty, { staysOnPage: true });
 * <Button onClick={() => ask(() => form.reset())}>{t("undo")}</Button>
 * {question}
 */
export function useUnsavedChanges(
    dirty: boolean,
    { staysOnPage = false }: { staysOnPage?: boolean } = {},
): { ask: (discard: Leave) => void; question: ReactNode } {
    const t = useTranslations("UnsavedChanges");
    const router = useRouter();
    const [discard, setDiscard] = useState<Leave | null>(null);
    const lastField = useRef<HTMLElement | null>(null);
    const discarded = useRef(false);

    const open = useCallback((next: Leave) => {
        discarded.current = false;
        setDiscard(() => next);
    }, []);

    // Pressing X, Cancel or a link takes the focus: "Keep editing" gives it back to the field
    useEffect(() => {
        function remember({ target }: FocusEvent) {
            if (target instanceof HTMLElement && target.matches(FIELDS)) lastField.current = target;
        }
        document.addEventListener("focusin", remember);
        return () => document.removeEventListener("focusin", remember);
    }, []);

    // Before the next gesture, however soon: an ordinary effect may run after it
    useLayoutEffect(() => {
        if (!dirty) return;
        const ask = (link: HTMLAnchorElement) => {
            // A menu over the form closes now, as it would on following the link: "Keep editing" returns to the form
            const layer = link.closest("[role=dialog], [role=menu]");
            if (layer && !layer.contains(lastField.current)) {
                link.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
            }
            open(() => {
                // Gone with its menu
                if (!link.isConnected) return router.push(link.href);
                following = true;
                link.click();
                following = false;
            });
        };
        return protect({ ask, staysOnPage });
    }, [dirty, staysOnPage, open, router]);

    const question = (
        <AlertDialog open={discard !== null} onOpenChange={(next) => !next && setDiscard(null)}>
            <AlertDialogContent
                finalFocus={() => {
                    const field = lastField.current;
                    return !discarded.current && field?.isConnected ? field : true;
                }}>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t("title")}</AlertDialogTitle>
                    <AlertDialogDescription>{t("description")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t("keepEditing")}</AlertDialogCancel>
                    <Button
                        type="button"
                        variant="destructive"
                        onClick={() => {
                            discarded.current = true;
                            setDiscard(null);
                            discard?.();
                        }}>
                        {t("discard")}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );

    return { ask: (next) => (dirty ? open(next) : next()), question };
}
