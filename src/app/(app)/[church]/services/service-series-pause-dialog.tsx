"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialog, FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
    type PauseServiceSeriesFormInput,
    type ResumeServiceSeriesInput,
    pauseServiceSeriesFormSchema,
    resumeServiceSeriesSchema,
} from "@/features/services/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { pauseServiceSeriesAction, resumeServiceSeriesAction } from "./actions";
import { ServiceInput } from "./service-fields";

type PauseServiceSeriesDialogProps = {
    churchId: string;
    today: string;
    series: { id: string; name: string; effectiveStartDate: string; version: string };
};

export function PauseServiceSeriesDialog(props: PauseServiceSeriesDialogProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog trigger={<Button variant="outline">{t("pauseSeries")}</Button>}>
            <PauseServiceSeriesForm {...props} />
        </FormDialog>
    );
}

/** The dialog's form, over the series as the page had it when the dialog opened. */
function PauseServiceSeriesForm({ churchId, today, series: current }: PauseServiceSeriesDialogProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [series] = useState(current);
    const id = useId();
    const earliest = series.effectiveStartDate > today ? series.effectiveStartDate : today;
    const defaultValues = { pauseDate: earliest, resumeDate: "" };
    const form = useForm<PauseServiceSeriesFormInput>({
        resolver: zodResolver(pauseServiceSeriesFormSchema(validation)),
        defaultValues,
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function submit(values: PauseServiceSeriesFormInput) {
        const payload = values.resumeDate
            ? { pauseDate: values.pauseDate, resumeDate: values.resumeDate }
            : { pauseDate: values.pauseDate };
        const result = await call(pauseServiceSeriesAction, churchId, series.id, payload, series.version);
        if (!result.ok)
            return applyRefusal(form, result, { INVALID_SERIES_PAUSE_DATE: "pauseDate", INVALID_SERIES_PAUSE_RESUME_DATE: "resumeDate" });
        toast.success(t("seriesPaused"));
        close();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
            <DialogHeader>
                <DialogTitle>{t("pauseSeriesTitle", { name: series.name })}</DialogTitle>
                <DialogDescription>{t("pauseSeriesDescription")}</DialogDescription>
            </DialogHeader>
            <Controller
                name="pauseDate"
                control={form.control}
                render={({ field, fieldState: { error } }) => (
                    <ServiceInput {...field} id={`${id}-pause-date`} label={t("pauseDate")} type="date" error={error} />
                )}
            />
            <Controller
                name="resumeDate"
                control={form.control}
                render={({ field, fieldState: { error } }) => (
                    <ServiceInput {...field} id={`${id}-resume-date`} label={t("resumeDateOptional")} type="date" error={error} />
                )}
            />
            <FormDialogFooter submitLabel={t("confirmPause")} failure={failureOf(form)} />
        </form>
    );
}

type ResumeServiceSeriesDialogProps = {
    churchId: string;
    today: string;
    series: { id: string; name: string; pausedFrom: string; resumesOn: string | null; version: string };
};

export function ResumeServiceSeriesDialog(props: ResumeServiceSeriesDialogProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog trigger={<Button variant="outline">{t("resumeSeries")}</Button>}>
            <ResumeServiceSeriesForm {...props} />
        </FormDialog>
    );
}

/** The dialog's form, over the series as the page had it when the dialog opened. */
function ResumeServiceSeriesForm({ churchId, today, series: current }: ResumeServiceSeriesDialogProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [series] = useState(current);
    const id = useId();
    const defaultResumeDate = series.resumesOn ?? (series.pausedFrom > today ? series.pausedFrom : today);
    const defaultValues = { resumeDate: defaultResumeDate };
    const form = useForm<ResumeServiceSeriesInput>({
        resolver: zodResolver(resumeServiceSeriesSchema(validation)),
        defaultValues,
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function submit(values: ResumeServiceSeriesInput) {
        const result = await call(resumeServiceSeriesAction, churchId, series.id, values, series.version);
        if (!result.ok)
            return applyRefusal(form, result, { INVALID_SERIES_RESUME_DATE: "resumeDate", INVALID_SERIES_PAUSE_RESUME_DATE: "resumeDate" });
        toast.success(t("seriesResumed"));
        close();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
            <DialogHeader>
                <DialogTitle>{t("resumeSeriesTitle", { name: series.name })}</DialogTitle>
                <DialogDescription>{t("resumeSeriesDescription")}</DialogDescription>
            </DialogHeader>
            <Controller
                name="resumeDate"
                control={form.control}
                render={({ field, fieldState: { error } }) => (
                    <ServiceInput {...field} id={`${id}-resume-date`} label={t("resumeDate")} type="date" error={error} />
                )}
            />
            <FormDialogFooter submitLabel={t("confirmResume")} failure={failureOf(form)} />
        </form>
    );
}
