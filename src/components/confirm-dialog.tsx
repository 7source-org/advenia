"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type ConfirmDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    description?: string;
    confirmLabel?: string;
    /** Red confirm button (deletions, irreversible actions) */
    destructive?: boolean;
    /** May be async: the button shows a loading state until it resolves; `false` keeps the dialog open, to ask again */
    onConfirm: () => void | false | Promise<void | false>;
};

/**
 * Confirmation for destructive or irreversible actions.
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
    onConfirm,
}: ConfirmDialogProps) {
    const t = useTranslations("Common");
    const [pending, startTransition] = useTransition();

    return (
        <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                    {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={pending}>{t("cancel")}</AlertDialogCancel>
                    <AlertDialogAction
                        variant={destructive ? "destructive" : "default"}
                        disabled={pending}
                        onClick={() =>
                            startTransition(async () => {
                                if ((await onConfirm()) !== false) onOpenChange(false);
                            })
                        }>
                        {pending ? t("pleaseWait") : (confirmLabel ?? t("confirm"))}
                    </AlertDialogAction>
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
