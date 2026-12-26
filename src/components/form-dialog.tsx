"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
    type ComponentProps,
    createContext,
    Fragment,
    type ReactElement,
    type ReactNode,
    use,
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
    useTransition,
} from "react";
import { ActionFailure, type CurrentVersion } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";

type FormState = {
    /** Something typed would be lost; back to what it was is no change */
    dirty: boolean;
    /** The dialog can't be closed meanwhile */
    saving: boolean;
    /** Only an explicit button closes the dialog (no Esc, no outside tap, no X): for a secret shown once */
    explicitCloseOnly?: boolean;
};

type FormDialogState = {
    saving: boolean;
    /** `undefined` once the form is gone */
    report: (form: string, state: FormState | undefined) => void;
    close: () => void;
    current: CurrentVersion;
};

const FormDialogContext = createContext<FormDialogState | null>(null);

function useFormDialogContext() {
    const context = use(FormDialogContext);
    if (!context) throw new Error("A dialog's form goes inside FormDialog");
    return context;
}

type FormDialogProps = {
    /** The button that opens it; without one, the parent holds `open` */
    trigger?: ReactElement;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** The content's size and scrolling */
    className?: string;
    /** Where the focus starts, when not on the first control: the title of a dialog that first reads its record */
    initialFocus?: ComponentProps<typeof DialogContent>["initialFocus"];
    /** Where the focus goes on closing, when not to what opened it */
    finalFocus?: ComponentProps<typeof DialogContent>["finalFocus"];
    /**
     * The form, a component of its own that calls `useDialogForm`: each opening mounts a new one, even while the last is
     * still fading out. More than one form, or a step after it (a key just created), are components in here too
     */
    children: ReactNode;
};

/**
 * A dialog with a form. Esc, a tap outside, X, Cancel, a link of the app and closing the tab ask "Discard the changes?" when
 * something changed, and nothing closes it while it saves. A save refused because someone else changed the record keeps the
 * text and offers "Load the current version": the page is read again and the form mounted anew with its record.
 *
 * @example
 * <FormDialog trigger={<Button>{t("edit")}</Button>}>
 *     <MinistryForm ministry={ministry} />
 * </FormDialog>
 *
 * // In MinistryForm; the refusal stays in `failure`
 * const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });
 * <form method="post" onSubmit={...}>
 *     <FormDialogFooter submitLabel={t("save")} failure={failure} />
 * </form>
 */
export function FormDialog({
    trigger,
    open: outerOpen,
    onOpenChange: onOuterOpenChange,
    className,
    initialFocus,
    finalFocus,
    children,
}: FormDialogProps) {
    const [ownOpen, setOwnOpen] = useState(false);
    const open = outerOpen ?? ownOpen;
    const onOpenChange = (next: boolean) => (outerOpen === undefined ? setOwnOpen(next) : onOuterOpenChange?.(next));
    const [last, setLast] = useState({ open, opening: 0 });
    if (open !== last.open) setLast({ open, opening: open ? last.opening + 1 : last.opening });

    const [forms, setForms] = useState<Record<string, FormState | undefined>>({});
    const report = useCallback((form: string, state: FormState | undefined) => setForms((now) => ({ ...now, [form]: state })), []);
    const dirty = Object.values(forms).some((form) => form?.dirty);
    const saving = Object.values(forms).some((form) => form?.saving);
    const explicitCloseOnly = Object.values(forms).some((form) => form?.explicitCloseOnly);
    const { ask, question } = useUnsavedChanges(open && dirty);
    const close = () => onOpenChange(false);
    const router = useRouter();
    const content = useRef<HTMLDivElement>(null);
    const [loads, setLoads] = useState(0);
    const [loading, startLoading] = useTransition();

    function load() {
        startLoading(() => {
            router.refresh();
            // In the same transition: the new form mounts together with the record the page read
            setLoads((count) => count + 1);
        });
    }

    // The button that loaded it went away with the old form
    useEffect(() => {
        if (loads > 0) content.current?.focus();
    }, [loads]);

    function change(next: boolean) {
        if (next) onOpenChange(true);
        else if (!saving && !explicitCloseOnly) ask(close);
    }

    return (
        <Dialog open={open} onOpenChange={change} disablePointerDismissal={explicitCloseOnly}>
            {trigger && <DialogTrigger render={trigger} />}
            <DialogContent
                ref={content}
                className={className}
                initialFocus={initialFocus}
                finalFocus={finalFocus}
                showCloseButton={!explicitCloseOnly}>
                <FormDialogContext value={{ saving, report, close, current: { load: () => ask(load), loading } }}>
                    <Fragment key={`${last.opening}:${loads}`}>{children}</Fragment>
                </FormDialogContext>
            </DialogContent>
            {/* Inside this dialog's root, so that Esc closes only the question */}
            {question}
        </Dialog>
    );
}

/**
 * What a dialog's form tells its `FormDialog`, which adds up what each of its forms says. `close` closes it without asking,
 * once saved; Cancel is a `DialogClose`.
 */
export function useDialogForm({ dirty, saving, explicitCloseOnly }: FormState): { close: () => void } {
    const { report, close } = useFormDialogContext();
    const form = useId();
    // Rendered again before the next gesture, however soon: an ordinary effect let a quick tap outside see the last state
    useLayoutEffect(() => {
        report(form, { dirty, saving, explicitCloseOnly });
        return () => report(form, undefined);
    }, [report, form, dirty, saving, explicitCloseOnly]);
    return { close };
}

type FormDialogFooterProps = {
    submitLabel: string;
    /** While it saves; default "Saving…" */
    pendingLabel?: string;
    /** The last refusal, shown until the next attempt */
    failure?: { error?: string; code?: string };
    /** In a dialog with more than one form: whether this one is what saves */
    pending?: boolean;
};

/** The end of a dialog's form: the refusal, Cancel and the button that saves. */
export function FormDialogFooter({ submitLabel, pendingLabel, failure, pending }: FormDialogFooterProps) {
    const t = useTranslations("Common");
    const { saving, current } = useFormDialogContext();
    const working = pending ?? saving;
    return (
        <>
            <ActionFailure failure={failure} current={current} />
            <DialogFooter>
                <DialogClose disabled={saving} render={<Button type="button" variant="outline" />}>
                    {t("cancel")}
                </DialogClose>
                <PendingButton type="submit" pending={working} disabled={saving && !working} pendingLabel={pendingLabel ?? t("saving")}>
                    {submitLabel}
                </PendingButton>
            </DialogFooter>
        </>
    );
}
