"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
    type PauseServiceSeriesFormInput,
    type ResumeServiceSeriesInput,
    pauseServiceSeriesFormSchema,
    resumeServiceSeriesSchema,
} from "@/features/services/schemas";
import { pauseServiceSeriesAction, resumeServiceSeriesAction } from "./actions";
import { ServiceInput } from "./service-fields";

export function PauseServiceSeriesDialog({
    churchId,
    today,
    series,
}: {
    churchId: string;
    today: string;
    series: { id: string; name: string; effectiveStartDate: string; resumesOn: string | null; version: string };
}) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const id = useId();
    const earliest = series.resumesOn ?? (series.effectiveStartDate > today ? series.effectiveStartDate : today);
    const defaultValues = { pauseDate: earliest, resumeDate: "" };
    const form = useForm<PauseServiceSeriesFormInput>({
        resolver: zodResolver(pauseServiceSeriesFormSchema(validation)),
        defaultValues,
    });

    async function submit(values: PauseServiceSeriesFormInput) {
        const payload = values.resumeDate
            ? { pauseDate: values.pauseDate, resumeDate: values.resumeDate }
            : { pauseDate: values.pauseDate };
        const result = await pauseServiceSeriesAction(churchId, series.id, payload, series.version);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("seriesPaused"));
        setOpen(false);
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next) form.reset(defaultValues);
            }}>
            <DialogTrigger render={<Button variant="outline" />}>{t("pauseSeries")}</DialogTrigger>
            <DialogContent>
                <form onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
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
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {t("confirmPause")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

export function ResumeServiceSeriesDialog({
    churchId,
    today,
    series,
}: {
    churchId: string;
    today: string;
    series: { id: string; name: string; pausedFrom: string; resumesOn: string | null; version: string };
}) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const id = useId();
    const defaultResumeDate = series.resumesOn ?? (series.pausedFrom > today ? series.pausedFrom : today);
    const defaultValues = { resumeDate: defaultResumeDate };
    const form = useForm<ResumeServiceSeriesInput>({
        resolver: zodResolver(resumeServiceSeriesSchema(validation)),
        defaultValues,
    });

    async function submit(values: ResumeServiceSeriesInput) {
        const result = await resumeServiceSeriesAction(churchId, series.id, values, series.version);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("seriesResumed"));
        setOpen(false);
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next) form.reset(defaultValues);
            }}>
            <DialogTrigger render={<Button variant="outline" />}>{t("resumeSeries")}</DialogTrigger>
            <DialogContent>
                <form onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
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
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {t("confirmResume")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
