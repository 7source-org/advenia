"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { deleteChurchAction, setChurchActiveAction } from "./actions";

type ChurchActionsProps = { church: { id: string; name: string; active: boolean; updatedAt: Date } };

/** The Instance administrator's acts on one Church of the list: deactivate or reactivate it, or delete it for good. */
export function ChurchActions({ church }: ChurchActionsProps) {
    const t = useTranslations("Churches");
    const [pending, startTransition] = useTransition();
    const confirmDeactivate = useConfirmDialog();
    const [deleting, setDeleting] = useState(false);
    const [typed, setTyped] = useState("");

    const setActive = (active: boolean) =>
        startTransition(async () => {
            const result = await setChurchActiveAction(church.id, active, church.updatedAt.toISOString());
            if (result.ok) toast.success(active ? t("reactivated", { name: church.name }) : t("deactivated", { name: church.name }));
            else toast.error(result.error);
        });

    const remove = () =>
        startTransition(async () => {
            const result = await deleteChurchAction(church.id, { name: typed });
            if (!result.ok) {
                toast.error(result.error);
                return;
            }
            toast.success(t("deleted", { name: church.name }));
            setDeleting(false);
        });

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={<Button variant="ghost" size="icon" disabled={pending} aria-label={t("actionsFor", { name: church.name })} />}>
                    <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    {church.active ? (
                        <DropdownMenuItem onClick={confirmDeactivate.show}>{t("deactivate")}</DropdownMenuItem>
                    ) : (
                        <DropdownMenuItem onClick={() => setActive(true)}>{t("reactivate")}</DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        variant="destructive"
                        onClick={() => {
                            setTyped("");
                            setDeleting(true);
                        }}>
                        {t("delete")}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <ConfirmDialog
                open={confirmDeactivate.open}
                onOpenChange={confirmDeactivate.onOpenChange}
                title={t("deactivateTitle", { name: church.name })}
                description={t("deactivateDescription")}
                confirmLabel={t("deactivate")}
                onConfirm={() => setActive(false)}
            />
            <Dialog open={deleting} onOpenChange={setDeleting}>
                <DialogContent>
                    <form
                        className="grid gap-4"
                        onSubmit={(event) => {
                            event.preventDefault();
                            remove();
                        }}>
                        <DialogHeader>
                            <DialogTitle>{t("deleteTitle", { name: church.name })}</DialogTitle>
                            <DialogDescription>{t("deleteDescription")}</DialogDescription>
                        </DialogHeader>
                        <Field>
                            <FieldLabel htmlFor={`delete-${church.id}`}>{t("deleteConfirmLabel")}</FieldLabel>
                            <Input
                                id={`delete-${church.id}`}
                                value={typed}
                                onChange={(event) => setTyped(event.target.value)}
                                autoComplete="off"
                            />
                            <FieldDescription>{t("deleteConfirmHint", { name: church.name })}</FieldDescription>
                        </Field>
                        <DialogFooter>
                            <Button type="submit" variant="destructive" disabled={pending || typed.trim() !== church.name}>
                                {pending ? t("deleting") : t("deleteForGood")}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    );
}
