"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MoreHorizontalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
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
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ChurchListItem, type DeleteChurchInput, deleteChurchSchema } from "@/features/churches/schemas";
import { deleteChurchAction, setChurchActiveAction } from "./actions";

type ChurchActionsProps = {
    church: Pick<ChurchListItem, "id" | "name" | "active" | "updatedAt" | "importedAt" | "importActivatedAt">;
};

/** The Instance administrator's acts on one Church of the list: deactivate or reactivate it, or delete it for good. */
export function ChurchActions({ church }: ChurchActionsProps) {
    const t = useTranslations("Churches");
    const tValidation = useTranslations("Validation");
    const [pending, startTransition] = useTransition();
    const confirmDeactivate = useConfirmDialog();
    // Deleting is a Dialog, not a ConfirmDialog: it asks for the Church's name to be typed
    const [deleteOpen, setDeleteOpen] = useState(false);
    const schema = useMemo(() => deleteChurchSchema(tValidation), [tValidation]);
    const form = useForm<DeleteChurchInput>({ resolver: zodResolver(schema), defaultValues: { name: "" } });
    const typed = useWatch({ control: form.control, name: "name" });

    // An imported Church's first activation invites those who were its administrators
    const invites = church.importedAt !== null && church.importActivatedAt === null;

    const setActive = (active: boolean) =>
        startTransition(async () => {
            const result = await setChurchActiveAction(church.id, active, church.updatedAt.toISOString());
            const done = !active ? "deactivated" : invites ? "importedActivated" : "reactivated";
            if (result.ok) toast.success(t(done, { name: church.name }));
            else toast.error(result.error);
        });

    async function remove(values: DeleteChurchInput) {
        const result = await deleteChurchAction(church.id, values);
        if (!result.ok) {
            for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
                form.setError(field as keyof DeleteChurchInput, { message: messages?.[0] });
            }
            toast.error(result.error);
            return;
        }
        toast.success(t("deleted", { name: church.name }));
        setDeleteOpen(false);
    }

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
                        <DropdownMenuItem onClick={() => setActive(true)}>
                            {t(invites ? "activateImported" : "reactivate")}
                        </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        variant="destructive"
                        onClick={() => {
                            form.reset();
                            setDeleteOpen(true);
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
            <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
                <DialogContent>
                    <form method="post" onSubmit={form.handleSubmit(remove)} noValidate className="grid gap-4">
                        <DialogHeader>
                            <DialogTitle>{t("deleteTitle", { name: church.name })}</DialogTitle>
                            <DialogDescription>{t("deleteDescription")}</DialogDescription>
                        </DialogHeader>
                        <Controller
                            name="name"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor={`delete-${church.id}`}>{t("deleteConfirmLabel")}</FieldLabel>
                                    <Input {...field} id={`delete-${church.id}`} autoComplete="off" aria-invalid={fieldState.invalid} />
                                    <FieldDescription>{t("deleteConfirmHint", { name: church.name })}</FieldDescription>
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        <DialogFooter>
                            {/* The service checks the name too: this only saves a round trip */}
                            <Button
                                type="submit"
                                variant="destructive"
                                disabled={form.formState.isSubmitting || typed.trim() !== church.name}>
                                {form.formState.isSubmitting ? t("deleting") : t("deleteForGood")}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    );
}
