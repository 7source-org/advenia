"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import {
    type CreateMinistryFormValues,
    type CreateMinistryInput,
    DEFAULT_MINISTRY_ICON,
    createMinistrySchema,
} from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { createMinistryAction } from "./actions";
import type { CreateMinistryFormProps } from "./create-ministry-dialog";
import { MinistryFormFields } from "./ministry-form-fields";

export function CreateMinistryForm({ churchId, suggestedColor }: CreateMinistryFormProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => createMinistrySchema(tValidation), [tValidation]);
    const form = useForm<CreateMinistryFormValues, unknown, CreateMinistryInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: "", description: "", icon: DEFAULT_MINISTRY_ICON, color: suggestedColor },
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function onSubmit(values: CreateMinistryInput) {
        const result = await call(createMinistryAction, churchId, values);
        if (!result.ok) return applyRefusal(form, result, { MINISTRY_NAME_TAKEN: "name" });
        toast.success(t("created", { name: values.name }));
        close();
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                <MinistryFormFields fallbackColor={suggestedColor} />
                <FormDialogFooter submitLabel={t("create")} pendingLabel={t("creating")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
