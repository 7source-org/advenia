"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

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
    /** The field's label ("Type the person's name to confirm") */
    label: string;
    /** Under the field, naming what to type ("Type Davi Lima exactly as shown.") */
    hint: string;
    /** The destructive button, naming the act ("Remove for good") */
    confirmLabel: string;
    /** Shown while confirming */
    pendingLabel: string;
    /** The reversible alternative, offered beside Cancel ("Deactivate instead"); choosing it closes this dialog */
    alternative?: { label: string; onSelect: () => void };
    /** May be async: true closes the dialog; false (refused, told by a toast) keeps it open with what was typed */
    onConfirm: (typed: string) => Promise<boolean> | boolean;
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
    const [pending, startTransition] = useTransition();
    const change = (next: boolean) => {
        if (pending) return;
        if (!next) setTyped("");
        onOpenChange(next);
    };

    return (
        <Dialog open={open} onOpenChange={change}>
            <DialogContent>
                <form
                    method="post"
                    noValidate
                    className="grid gap-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        startTransition(async () => {
                            if (await onConfirm(typed)) {
                                setTyped("");
                                onOpenChange(false);
                            }
                        });
                    }}>
                    <DialogHeader>
                        <DialogTitle>{title}</DialogTitle>
                        <DialogDescription>{description}</DialogDescription>
                    </DialogHeader>
                    {children && <div className="grid gap-2 text-sm">{children}</div>}
                    <Field>
                        <FieldLabel htmlFor={id}>{label}</FieldLabel>
                        <Input
                            id={id}
                            value={typed}
                            onChange={(event) => setTyped(event.target.value)}
                            autoComplete="off"
                            aria-describedby={`${id}-hint`}
                        />
                        <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
                    </Field>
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
                        <Button type="submit" variant="destructive" disabled={pending || typed.trim() !== expected.trim()}>
                            {pending ? pendingLabel : confirmLabel}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
