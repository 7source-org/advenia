"use client";

import { useTranslations } from "next-intl";
import { createContext, Fragment, type ReactElement, type ReactNode, use, useLayoutEffect, useState } from "react";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { useFormDialog } from "@/hooks/use-form-dialog";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";

type FormState = {
    /** Something typed would be lost; back to what it was is no change */
    dirty: boolean;
    /** The dialog can't be closed meanwhile */
    saving: boolean;
};

const UNTOUCHED: FormState = { dirty: false, saving: false };

const FormDialogContext = createContext<{ saving: boolean; report: (state: FormState) => void; close: () => void } | null>(null);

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
    /** The form, a component of its own that calls `useDialogForm`: each opening mounts a new one */
    children: ReactNode;
};

/**
 * A dialog with a form. Esc, a tap outside, X, Cancel, a link of the app and closing the tab ask "Discard the changes?" when
 * something changed, and nothing closes it while it saves.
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
export function FormDialog({ trigger, open: outerOpen, onOpenChange: onOuterOpenChange, className, children }: FormDialogProps) {
    const { open, opening, onOpenChange } = useFormDialog(
        outerOpen === undefined ? undefined : { open: outerOpen, onOpenChange: (next) => onOuterOpenChange?.(next) },
    );
    const [{ dirty, saving }, report] = useState(UNTOUCHED);
    const { ask, question } = useUnsavedChanges(open && dirty);
    const close = () => onOpenChange(false);

    function change(next: boolean) {
        if (next) onOpenChange(true);
        else if (!saving) ask(close);
    }

    return (
        <Dialog open={open} onOpenChange={change}>
            {trigger && <DialogTrigger render={trigger} />}
            <DialogContent className={className}>
                <FormDialogContext value={{ saving, report, close }}>
                    <Fragment key={opening}>{children}</Fragment>
                </FormDialogContext>
            </DialogContent>
            {/* Inside this dialog's root, so that Esc closes only the question */}
            {question}
        </Dialog>
    );
}

/** What a dialog's form tells its `FormDialog`. `close` closes it without asking, once saved; Cancel is a `DialogClose`. */
export function useDialogForm({ dirty, saving }: FormState): { close: () => void } {
    const { report, close } = useFormDialogContext();
    // Rendered again before the next gesture, however soon: an ordinary effect let a quick tap outside see the last state
    useLayoutEffect(() => {
        report({ dirty, saving });
        return () => report(UNTOUCHED);
    }, [report, dirty, saving]);
    return { close };
}

type FormDialogFooterProps = {
    submitLabel: string;
    /** While it saves; default "Saving…" */
    pendingLabel?: string;
    /** The last refusal, shown until the next attempt */
    failure?: { error?: string; code?: string };
};

/** The end of a dialog's form: the refusal, Cancel and the button that saves. */
export function FormDialogFooter({ submitLabel, pendingLabel, failure }: FormDialogFooterProps) {
    const t = useTranslations("Common");
    const { saving } = useFormDialogContext();
    return (
        <>
            <ActionFailure failure={failure} />
            <DialogFooter>
                <DialogClose disabled={saving} render={<Button type="button" variant="outline" />}>
                    {t("cancel")}
                </DialogClose>
                <PendingButton type="submit" pending={saving} pendingLabel={pendingLabel ?? t("saving")}>
                    {submitLabel}
                </PendingButton>
            </DialogFooter>
        </>
    );
}
