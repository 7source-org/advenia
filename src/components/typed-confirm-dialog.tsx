"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ConfirmResult, useConfirm } from "@/hooks/use-confirm";

type TypedConfirmDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    /** One sentence under the title: what the action does */
    description: string;
    /** What goes, what stays: shown between the description and the field */
    children?: React.ReactNode;
    /** What has to be typed (surrounding spaces ignored) for the confirm button to work */
    expected: string;
    /** For what is the same in any letter case, as an e-mail; a name is typed as written */
    ignoreCase?: boolean;
    /** The field's label ("Type the person's name to confirm") */
    label: string;
    /** Under the field, naming what to type ("Type Davi Lima exactly as shown.") */
    hint: string;
    /** The destructive button, naming the act ("Remove for good") */
    confirmLabel: string;
    /** Shown while confirming; default "Please wait…" */
    pendingLabel?: string;
    /** The reversible alternative, offered beside Cancel ("Deactivate instead"); choosing it closes this dialog */
    alternative?: { label: string; onSelect: () => void };
    /** The act, as in `ConfirmDialog`: a refusal keeps the dialog open with its `error` and with what was typed */
    onConfirm: (typed: string) => Promise<ConfirmResult>;
};

/**
 * Confirmation for an irreversible act that erases something for good (data, a Church): the person types its name, so
 * nobody erases by mistake. The service checks what was typed again; the dialog only saves a round trip. Offers the
 * reversible alternative when there is one.
 */
export function TypedConfirmDialog({
    open,
    onOpenChange,
    title,
    description,
    children,
    expected,
    ignoreCase = false,
    label,
    hint,
    confirmLabel,
    pendingLabel,
    alternative,
    onConfirm,
}: TypedConfirmDialogProps) {
    const t = useTranslations("Common");
    const id = useId();
    const [typed, setTyped] = useState("");
    // Typed anew each time: a name left from before would leave the act one click away
    const { pending, failure, change, confirm } = useConfirm(open, (next) => {
        if (!next) setTyped("");
        onOpenChange(next);
    });
    const comparable = (text: string) => (ignoreCase ? text.trim().toLowerCase() : text.trim());

    return (
        <Dialog open={open} onOpenChange={change}>
            <DialogContent>
                <form
                    method="post"
                    noValidate
                    className="grid gap-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        confirm(() => onConfirm(typed));
                    }}>
                    <DialogHeader>
                        <DialogTitle>{title}</DialogTitle>
                        <DialogDescription>{description}</DialogDescription>
                    </DialogHeader>
                    {children && <div className="grid gap-2 text-base">{children}</div>}
                    <Field>
                        <FieldLabel htmlFor={id}>{label}</FieldLabel>
                        <Input
                            id={id}
                            value={typed}
                            onChange={(event) => setTyped(event.target.value)}
                            autoComplete="off"
                            spellCheck={false}
                            aria-describedby={`${id}-hint`}
                        />
                        <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
                    </Field>
                    <ActionFailure failure={failure} />
                    <DialogFooter className="gap-2">
                        <Button type="button" variant="outline" disabled={pending} onClick={() => change(false)}>
                            {t("cancel")}
                        </Button>
                        {alternative && (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={pending}
                                onClick={() => {
                                    change(false);
                                    alternative.onSelect();
                                }}>
                                {alternative.label}
                            </Button>
                        )}
                        <PendingButton
                            type="submit"
                            variant="destructive"
                            pending={pending}
                            pendingLabel={pendingLabel}
                            disabled={comparable(typed) !== comparable(expected)}>
                            {confirmLabel}
                        </PendingButton>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
