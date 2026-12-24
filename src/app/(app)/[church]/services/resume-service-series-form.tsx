"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { type ResumeServiceSeriesInput, resumeServiceSeriesSchema } from "@/features/services/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { resumeServiceSeriesAction } from "./actions";
import { ServiceField } from "./service-fields";
import type { ResumeServiceSeriesFormProps } from "./service-series-pause-dialog";

export function ResumeServiceSeriesForm({ churchId, today, series }: ResumeServiceSeriesFormProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [resolver] = useState(() => zodResolver(resumeServiceSeriesSchema(validation)));
    const form = useForm<ResumeServiceSeriesInput>({
        resolver,
        defaultValues: { resumeDate: series.resumesOn ?? (series.pausedFrom > today ? series.pausedFrom : today) },
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function save(values: ResumeServiceSeriesInput) {
        const result = await call(resumeServiceSeriesAction, churchId, series.id, values, series.version);
        if (!result.ok)
            return applyRefusal(form, result, { INVALID_SERIES_RESUME_DATE: "resumeDate", INVALID_SERIES_PAUSE_RESUME_DATE: "resumeDate" });
        toast.success(t("seriesResumed"));
        close();
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(save)} noValidate className="grid gap-4">
                <ServiceField name="resumeDate" label={t("resumeDate")} type="date" />
                <FormDialogFooter submitLabel={t("confirmResume")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
