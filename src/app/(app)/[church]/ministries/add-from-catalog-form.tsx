"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import {
    type AddFromMinistryCatalogFormValues,
    type AddFromMinistryCatalogInput,
    addFromMinistryCatalogSchema,
} from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { addFromMinistryCatalogAction } from "./actions";
import type { AddFromCatalogProps } from "./add-from-catalog-dialog";
import { MinistryCatalogChecklist } from "./ministry-catalog-checklist";

export function AddFromCatalogForm({ churchId, available }: AddFromCatalogProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => addFromMinistryCatalogSchema(tValidation), [tValidation]);
    const form = useForm<AddFromMinistryCatalogFormValues, unknown, AddFromMinistryCatalogInput>({
        resolver: zodResolver(schema),
        defaultValues: { keys: [] },
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function onSubmit(values: AddFromMinistryCatalogInput) {
        const result = await call(addFromMinistryCatalogAction, churchId, values);
        if (!result.ok) return applyRefusal(form, result);
        toast.success(t("added", { count: values.keys.length }));
        close();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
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
            <FormDialogFooter submitLabel={t("addSelected")} pendingLabel={t("adding")} failure={failureOf(form)} />
        </form>
    );
}
