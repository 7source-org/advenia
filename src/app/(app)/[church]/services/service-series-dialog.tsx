"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
    type CreateServiceSeriesInput,
    type ServiceSeriesEditFormInput,
    type ServiceSeriesSuggestion,
    createServiceSeriesSchema,
    serviceSeriesEditFormSchema,
} from "@/features/services/schemas";
import { createServiceSeriesAction, updateServiceSeriesAction } from "./actions";
import { ServiceInput, ServiceNextDay } from "./service-fields";

type Choice = ServiceSeriesSuggestion["key"] | "custom";

export function ServiceSeriesDialog({
    churchId,
    timeZone,
    today,
    suggestions,
    weekdays,
}: {
    churchId: string;
    timeZone: string;
    today: string;
    suggestions: ServiceSeriesSuggestion[];
    weekdays: { value: number; label: string }[];
}) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const [choice, setChoice] = useState<Choice>("custom");
    const id = useId();
    const form = useForm<CreateServiceSeriesInput>({
        resolver: zodResolver(createServiceSeriesSchema(validation)),
        defaultValues: { name: "", weekday: 1, effectiveStartDate: today, startTime: "", endTime: "", endsNextDay: false },
    });
    const choices = [
        { value: "custom" as const, label: t("customSeries") },
        ...suggestions.map(({ key }) => ({ value: key, label: t(`suggestions.${key}`) })),
    ];

    async function submit(values: CreateServiceSeriesInput) {
        const result = await createServiceSeriesAction(churchId, values);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("seriesCreated"));
        setOpen(false);
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next) {
                    setChoice("custom");
                    form.reset({ name: "", weekday: 1, effectiveStartDate: today, startTime: "", endTime: "", endsNextDay: false });
                }
            }}>
            <DialogTrigger render={<Button variant="outline" />}>
                <PlusIcon />
                {t("newSeries")}
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
                <form onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("newSeries")}</DialogTitle>
                        <DialogDescription>{t("createDescription", { timeZone })}</DialogDescription>
                    </DialogHeader>
                    <Field>
                        <FieldLabel htmlFor={`${id}-suggestion`}>{t("seriesPattern")}</FieldLabel>
                        <Select
                            items={choices}
                            value={choice}
                            onValueChange={(value) => {
                                if (value === null) return;
                                setChoice(value);
                                const suggestion = suggestions.find(({ key }) => key === value);
                                form.setValue("name", suggestion ? t(`suggestions.${suggestion.key}`) : "");
                                form.setValue("weekday", suggestion?.weekday ?? 1);
                            }}>
                            <SelectTrigger id={`${id}-suggestion`} className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {choices.map(({ value, label }) => (
                                    <SelectItem key={value} value={value}>
                                        {label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                    <Controller
                        name="name"
                        control={form.control}
                        render={({ field, fieldState: { error } }) => (
                            <ServiceInput {...field} id={`${id}-name`} label={t("name")} error={error} />
                        )}
                    />
                    <Controller
                        name="weekday"
                        control={form.control}
                        render={({ field }) => (
                            <Field>
                                <FieldLabel htmlFor={`${id}-weekday`}>{t("weekday")}</FieldLabel>
                                <Select items={weekdays} value={field.value} onValueChange={field.onChange}>
                                    <SelectTrigger id={`${id}-weekday`} className="w-full">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {weekdays.map(({ value, label }) => (
                                            <SelectItem key={value} value={value}>
                                                {label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </Field>
                        )}
                    />
                    {(
                        [
                            ["effectiveStartDate", "date"],
                            ["startTime", "time"],
                            ["endTime", "time"],
                        ] as const
                    ).map(([name, type]) => (
                        <Controller
                            key={name}
                            name={name}
                            control={form.control}
                            render={({ field, fieldState: { error } }) => (
                                <ServiceInput
                                    {...field}
                                    id={`${id}-${name}`}
                                    label={t(name)}
                                    type={type}
                                    error={error}
                                    value={field.value ?? ""}
                                />
                            )}
                        />
                    ))}
                    <Controller
                        name="endsNextDay"
                        control={form.control}
                        render={({ field }) => (
                            <ServiceNextDay id={`${id}-next-day`} checked={field.value} onCheckedChange={field.onChange} />
                        )}
                    />
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {t("createSeries")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

export function EditServiceSeriesDialog({
    churchId,
    timeZone,
    today,
    weekdays,
    series,
}: {
    churchId: string;
    timeZone: string;
    today: string;
    weekdays: { value: number; label: string }[];
    series: {
        id: string;
        name: string;
        weekday: number;
        startTime: string;
        endTime: string;
        endsNextDay: boolean;
        effectiveStartDate: string;
        version: string;
    };
}) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const id = useId();
    const defaultEffectiveDate = series.effectiveStartDate > today ? series.effectiveStartDate : today;
    const defaultValues = {
        name: series.name,
        weekday: series.weekday,
        effectiveDate: defaultEffectiveDate,
        startTime: series.startTime,
        endTime: series.endTime,
        endsNextDay: series.endsNextDay,
    };
    const form = useForm<ServiceSeriesEditFormInput>({
        resolver: zodResolver(serviceSeriesEditFormSchema(validation)),
        defaultValues,
    });

    async function submit(values: ServiceSeriesEditFormInput) {
        const result = await updateServiceSeriesAction(churchId, series.id, values, series.version);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("seriesUpdated"));
        setOpen(false);
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next) form.reset(defaultValues);
            }}>
            <DialogTrigger render={<Button variant="outline" />}>{t("edit")}</DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
                <form onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("editSeriesTitle", { name: series.name })}</DialogTitle>
                        <DialogDescription>{t("editSeriesDescription", { timeZone })}</DialogDescription>
                    </DialogHeader>
                    <Controller
                        name="name"
                        control={form.control}
                        render={({ field, fieldState: { error } }) => (
                            <ServiceInput {...field} id={`${id}-name`} label={t("name")} error={error} />
                        )}
                    />
                    <Controller
                        name="weekday"
                        control={form.control}
                        render={({ field }) => (
                            <Field>
                                <FieldLabel htmlFor={`${id}-weekday`}>{t("weekday")}</FieldLabel>
                                <Select items={weekdays} value={field.value} onValueChange={field.onChange}>
                                    <SelectTrigger id={`${id}-weekday`} className="w-full">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {weekdays.map(({ value, label }) => (
                                            <SelectItem key={value} value={value}>
                                                {label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </Field>
                        )}
                    />
                    {(
                        [
                            ["effectiveDate", "date"],
                            ["startTime", "time"],
                            ["endTime", "time"],
                        ] as const
                    ).map(([name, type]) => (
                        <Controller
                            key={name}
                            name={name}
                            control={form.control}
                            render={({ field, fieldState: { error } }) => (
                                <ServiceInput {...field} id={`${id}-${name}`} label={t(name)} type={type} error={error} />
                            )}
                        />
                    ))}
                    <Controller
                        name="endsNextDay"
                        control={form.control}
                        render={({ field }) => (
                            <ServiceNextDay id={`${id}-next-day`} checked={field.value} onCheckedChange={field.onChange} />
                        )}
                    />
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {t("save")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
