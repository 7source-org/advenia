"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { type PauseServiceSeriesFormInput, pauseServiceSeriesFormSchema } from "@/features/services/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { pauseServiceSeriesAction } from "./actions";
import { ServiceField } from "./service-fields";
import type { PauseServiceSeriesFormProps } from "./service-series-pause-dialog";

export function PauseServiceSeriesForm({ churchId, today, series }: PauseServiceSeriesFormProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [resolver] = useState(() => zodResolver(pauseServiceSeriesFormSchema(validation)));
    const form = useForm<PauseServiceSeriesFormInput>({
        resolver,
        defaultValues: { pauseDate: series.effectiveStartDate > today ? series.effectiveStartDate : today, resumeDate: "" },
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function save({ pauseDate, resumeDate }: PauseServiceSeriesFormInput) {
        const payload = resumeDate ? { pauseDate, resumeDate } : { pauseDate };
        const result = await call(pauseServiceSeriesAction, churchId, series.id, payload, series.version);
        if (!result.ok)
            return applyRefusal(form, result, { INVALID_SERIES_PAUSE_DATE: "pauseDate", INVALID_SERIES_PAUSE_RESUME_DATE: "resumeDate" });
        toast.success(t("seriesPaused"));
        close();
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(save)} noValidate className="grid gap-4">
                <ServiceField name="pauseDate" label={t("pauseDate")} type="date" />
                <ServiceField name="resumeDate" label={t("resumeDateOptional")} type="date" />
                <FormDialogFooter submitLabel={t("confirmPause")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
