"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { type ConfirmResult, useConfirm } from "@/hooks/use-confirm";

type ConfirmDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    description?: string;
    confirmLabel?: string;
    /** Red confirm button (deletions, irreversible actions) */
    destructive?: boolean;
    /** Where the focus goes when it closes, as Base UI takes it (default: back to what opened it) */
    finalFocus?: React.ComponentProps<typeof AlertDialogContent>["finalFocus"];
    /** The act, whose end decides: `ok` closes the dialog; a refusal keeps it open with its `error`, never a toast too */
    onConfirm: () => Promise<ConfirmResult>;
};

/**
 * Confirmation for destructive or irreversible actions. It can't be closed while the act runs.
 *
 * @example
 * const [open, setOpen] = useState(false);
 * <ConfirmDialog open={open} onOpenChange={setOpen} title={t("deleteTitle")} destructive onConfirm={remove} />
 */
export function ConfirmDialog({
    open,
    onOpenChange,
    title,
    description,
    confirmLabel,
    destructive = false,
    finalFocus,
    onConfirm,
}: ConfirmDialogProps) {
    const t = useTranslations("Common");
    const { pending, failure, change, confirm } = useConfirm(open, onOpenChange);

    return (
        <AlertDialog open={open} onOpenChange={change}>
            <AlertDialogContent finalFocus={finalFocus}>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                    {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
                </AlertDialogHeader>
                <ActionFailure failure={failure} />
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={pending}>{t("cancel")}</AlertDialogCancel>
                    <PendingButton variant={destructive ? "destructive" : "default"} pending={pending} onClick={() => confirm(onConfirm)}>
                        {confirmLabel ?? t("confirm")}
                    </PendingButton>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}

/** Shortcut for the ConfirmDialog open state. */
export function useConfirmDialog() {
    const [open, setOpen] = useState(false);
    return { open, onOpenChange: setOpen, show: () => setOpen(true) };
}
