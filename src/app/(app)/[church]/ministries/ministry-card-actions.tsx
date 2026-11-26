"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MoreHorizontalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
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
import {
    type Ministry,
    type UpdateMinistryFormValues,
    type UpdateMinistryInput,
    updateMinistrySchema,
} from "@/features/ministries/schemas";
import { deleteMinistryAction, updateMinistryAction } from "./actions";
import { MinistryFormFields } from "./ministry-form-fields";

/** A Ministry as the page sends it: its version (updatedAt) as ISO, sent back to update it safely. */
export type MinistryRow = Pick<Ministry, "id" | "name" | "description" | "icon" | "color"> & { updatedAt: string };

/** A Church administrator's actions on a Ministry card: edit (dialog) and delete (confirmed). */
export function MinistryCardActions({ churchId, ministry }: { churchId: string; ministry: MinistryRow }) {
    const t = useTranslations("Ministries");
    const [editing, setEditing] = useState(false);
    const confirmDelete = useConfirmDialog();

    async function remove() {
        const result = await deleteMinistryAction(churchId, ministry.id);
        if (result.ok) toast.success(t("deleted", { name: ministry.name }));
        else toast.error(result.error);
    }

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={t("actionsFor", { name: ministry.name })} />}>
                    <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setEditing(true)}>{t("edit")}</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={confirmDelete.show}>
                        {t("delete")}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <EditMinistryDialog churchId={churchId} ministry={ministry} open={editing} onOpenChange={setEditing} />
            <ConfirmDialog
                open={confirmDelete.open}
                onOpenChange={confirmDelete.onOpenChange}
                title={t("deleteTitle", { name: ministry.name })}
                description={t("deleteDescription")}
                confirmLabel={t("deleteConfirm")}
                destructive
                onConfirm={remove}
            />
        </>
    );
}

type EditMinistryDialogProps = {
    churchId: string;
    ministry: MinistryRow;
    open: boolean;
    onOpenChange: (open: boolean) => void;
};

/** Renames a Ministry and changes its description, icon and colour; refused if someone changed it since the page loaded. */
function EditMinistryDialog({ churchId, ministry, open, onOpenChange }: EditMinistryDialogProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");

    const schema = useMemo(() => updateMinistrySchema(tValidation), [tValidation]);
    const defaultValues = { name: ministry.name, description: ministry.description ?? "", icon: ministry.icon, color: ministry.color };
    const form = useForm<UpdateMinistryFormValues, unknown, UpdateMinistryInput>({ resolver: zodResolver(schema), defaultValues });

    function handleOpenChange(next: boolean) {
        onOpenChange(next);
        if (next) form.reset(defaultValues);
    }

    async function onSubmit(values: UpdateMinistryInput) {
        const result = await updateMinistryAction(churchId, ministry.id, values, ministry.updatedAt);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("updated", { name: values.name ?? ministry.name }));
        onOpenChange(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                <FormProvider {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                        <DialogHeader>
                            <DialogTitle>{t("editTitle")}</DialogTitle>
                            <DialogDescription>{t("editDescription")}</DialogDescription>
                        </DialogHeader>
                        <MinistryFormFields fallbackColor={ministry.color} />
                        <DialogFooter>
                            <Button type="submit" disabled={form.formState.isSubmitting}>
                                {form.formState.isSubmitting ? t("saving") : t("save")}
                            </Button>
                        </DialogFooter>
                    </form>
                </FormProvider>
            </DialogContent>
        </Dialog>
    );
}
