"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LibraryBigIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import {
    type AddFromMinistryCatalogFormValues,
    type AddFromMinistryCatalogInput,
    addFromMinistryCatalogSchema,
} from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { addFromMinistryCatalogAction } from "./actions";
import { MinistryCatalogChecklist, type MinistryCatalogOption } from "./ministry-catalog-checklist";

type AddFromCatalogDialogProps = {
    churchId: string;
    /** The catalogue entries the Church can still add, named in its default language */
    available: MinistryCatalogOption[];
};

/** "Add from catalog": the default Ministries the Church doesn't have, to tick and add (none ticked at first). */
export function AddFromCatalogDialog({ churchId, available }: AddFromCatalogDialogProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const [open, setOpen] = useState(false);

    const schema = useMemo(() => addFromMinistryCatalogSchema(tValidation), [tValidation]);
    const defaultValues: AddFromMinistryCatalogFormValues = { keys: [] };
    const form = useForm<AddFromMinistryCatalogFormValues, unknown, AddFromMinistryCatalogInput>({
        resolver: zodResolver(schema),
        defaultValues,
    });

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (next) form.reset(defaultValues);
    }

    async function onSubmit(values: AddFromMinistryCatalogInput) {
        const result = await call(addFromMinistryCatalogAction, churchId, values);
        if (!result.ok) return applyRefusal(form, result);
        toast.success(t("added", { count: values.keys.length }));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button variant="outline" />}>
                <LibraryBigIcon /> {t("addFromCatalog")}
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("addFromCatalogTitle")}</DialogTitle>
                        <DialogDescription>{t("addFromCatalogDescription")}</DialogDescription>
                    </DialogHeader>
                    {available.length === 0 ? (
                        <p className="text-muted-foreground">{t("catalogEmpty")}</p>
                    ) : (
                        <>
                            <Controller
                                name="keys"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <FieldSet data-invalid={fieldState.invalid}>
                                        <FieldLegend className="sr-only">{t("addFromCatalogTitle")}</FieldLegend>
                                        <MinistryCatalogChecklist
                                            options={available}
                                            value={field.value}
                                            onChange={field.onChange}
                                            idPrefix="catalog-ministry"
                                        />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </FieldSet>
                                )}
                            />
                            <ActionFailure failure={failureOf(form)} />
                            <DialogFooter>
                                <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("adding")}>
                                    {t("addSelected")}
                                </PendingButton>
                            </DialogFooter>
                        </>
                    )}
                </form>
            </DialogContent>
        </Dialog>
    );
}
