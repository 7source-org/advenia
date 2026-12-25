"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { type UpdateMinistryFormValues, type UpdateMinistryInput, updateMinistrySchema } from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { updateMinistryAction } from "./actions";
import { MinistryFormFields } from "./ministry-form-fields";
import type { MinistryRow } from "./ministry-row";

/** Renames a Ministry and changes its description, icon and colour; refused if someone changed it since the dialog opened. */
export function EditMinistryForm({ churchId, ministry }: { churchId: string; ministry: MinistryRow }) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => updateMinistrySchema(tValidation), [tValidation]);
    const form = useForm<UpdateMinistryFormValues, unknown, UpdateMinistryInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: ministry.name, description: ministry.description ?? "", icon: ministry.icon, color: ministry.color },
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function onSubmit(values: UpdateMinistryInput) {
        const result = await call(updateMinistryAction, churchId, ministry.id, values, ministry.updatedAt);
        if (!result.ok) return applyRefusal(form, result, { MINISTRY_NAME_TAKEN: "name" });
        toast.success(t("updated", { name: values.name ?? ministry.name }));
        close();
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                <MinistryFormFields fallbackColor={ministry.color} />
                <FormDialogFooter submitLabel={t("save")} pendingLabel={t("saving")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
