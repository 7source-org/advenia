"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { type Control, Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
    type CreateServiceSeriesInput,
    type SelectableServiceMinistry,
    type ServiceSeriesEditFormInput,
    type ServiceSeriesPlanMinistry,
    type ServiceSeriesSuggestion,
    type UpdateServiceSeriesInput,
    createServiceSeriesSchema,
    serviceSeriesEditFormSchema,
} from "@/features/services/schemas";
import { createServiceSeriesAction, updateServiceSeriesAction } from "./actions";
import { ServiceInput, ServiceNextDay } from "./service-fields";
import { ServicePlanEditor, planToInput, samePlanInput } from "./service-plan-editor";

type Choice = ServiceSeriesSuggestion["key"] | "custom";
type WeekdayOption = { value: number; label: string };
type PatternDateField = "effectiveStartDate" | "effectiveDate";

function ServiceSeriesPatternFields<T extends { name: string; weekday: number; startTime: string; endTime: string; endsNextDay: boolean }>({
    control,
    id,
    dateField,
    weekdays,
}: {
    control: Control<T>;
    id: string;
    dateField: PatternDateField;
    weekdays: WeekdayOption[];
}) {
    const t = useTranslations("Services");
    // Shared fields across create and edit forms; both schemas include the same pattern fields plus their date field.
    const typedControl = control as unknown as Control<CreateServiceSeriesInput & { effectiveDate: string }>;

    return (
        <>
            <Controller
                name="name"
                control={typedControl}
                render={({ field, fieldState: { error } }) => <ServiceInput {...field} id={`${id}-name`} label={t("name")} error={error} />}
            />
            <Controller
                name="weekday"
                control={typedControl}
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
                    [dateField, "date"],
                    ["startTime", "time"],
                    ["endTime", "time"],
                ] as const
            ).map(([name, type]) => (
                <Controller
                    key={name}
                    name={name}
                    control={typedControl}
                    render={({ field, fieldState: { error } }) => (
                        <ServiceInput {...field} id={`${id}-${name}`} label={t(name)} type={type} error={error} value={field.value ?? ""} />
                    )}
                />
            ))}
            <Controller
                name="endsNextDay"
                control={typedControl}
                render={({ field }) => <ServiceNextDay id={`${id}-next-day`} checked={field.value} onCheckedChange={field.onChange} />}
            />
        </>
    );
}

export function ServiceSeriesDialog({
    churchId,
    timeZone,
    today,
    suggestions,
    weekdays,
    availableMinistries,
}: {
    churchId: string;
    timeZone: string;
    today: string;
    suggestions: ServiceSeriesSuggestion[];
    weekdays: WeekdayOption[];
    availableMinistries: readonly SelectableServiceMinistry[];
}) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const [choice, setChoice] = useState<Choice>("custom");
    const id = useId();
    const form = useForm<CreateServiceSeriesInput>({
        resolver: zodResolver(createServiceSeriesSchema(validation)),
        defaultValues: { name: "", weekday: 1, effectiveStartDate: today, startTime: "", endTime: "", endsNextDay: false, ministries: [] },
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
                    form.reset({
                        name: "",
                        weekday: 1,
                        effectiveStartDate: today,
                        startTime: "",
                        endTime: "",
                        endsNextDay: false,
                        ministries: [],
                    });
                }
            }}>
            <DialogTrigger render={<Button variant="outline" />}>
                <PlusIcon />
                {t("newSeries")}
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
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
                    <ServiceSeriesPatternFields control={form.control} id={id} dateField="effectiveStartDate" weekdays={weekdays} />
                    <Controller
                        name="ministries"
                        control={form.control}
                        render={({ field, fieldState: { error } }) => (
                            <ServicePlanEditor
                                id={`${id}-plan`}
                                availableMinistries={availableMinistries}
                                value={field.value ?? []}
                                onChange={field.onChange}
                                mode="series"
                                error={error?.message}
                            />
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
    availableMinistries,
    series,
}: {
    churchId: string;
    timeZone: string;
    today: string;
    weekdays: WeekdayOption[];
    availableMinistries: readonly SelectableServiceMinistry[];
    series: {
        id: string;
        name: string;
        weekday: number;
        startTime: string;
        endTime: string;
        endsNextDay: boolean;
        effectiveStartDate: string;
        ministries: readonly ServiceSeriesPlanMinistry[];
        version: string;
    };
}) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const id = useId();
    const defaultEffectiveDate = series.effectiveStartDate > today ? series.effectiveStartDate : today;
    const initialPlan = planToInput(series.ministries);
    const defaultValues: ServiceSeriesEditFormInput = {
        name: series.name,
        weekday: series.weekday,
        effectiveDate: defaultEffectiveDate,
        startTime: series.startTime,
        endTime: series.endTime,
        endsNextDay: series.endsNextDay,
        ministries: initialPlan,
    };
    const form = useForm<ServiceSeriesEditFormInput>({
        resolver: zodResolver(serviceSeriesEditFormSchema(validation)),
        defaultValues,
    });

    async function submit(values: ServiceSeriesEditFormInput) {
        // Send only fields that changed so an earlier effective date does not pull future scheduled changes backward.
        const payload: UpdateServiceSeriesInput = { effectiveDate: values.effectiveDate };
        if (values.name !== series.name) payload.name = values.name;
        if (values.weekday !== series.weekday) payload.weekday = values.weekday;
        if (values.startTime !== series.startTime) payload.startTime = values.startTime;
        if (values.endTime !== series.endTime) payload.endTime = values.endTime;
        if (values.endsNextDay !== series.endsNextDay) payload.endsNextDay = values.endsNextDay;
        if (!samePlanInput(values.ministries, initialPlan)) payload.ministries = values.ministries;
        if (Object.keys(payload).length === 1) return void toast.error(validation("serviceEditRequired"));
        const result = await updateServiceSeriesAction(churchId, series.id, payload, series.version);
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
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
                <form onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("editSeriesTitle", { name: series.name })}</DialogTitle>
                        <DialogDescription>{t("editSeriesDescription", { timeZone })}</DialogDescription>
                    </DialogHeader>
                    <ServiceSeriesPatternFields control={form.control} id={id} dateField="effectiveDate" weekdays={weekdays} />
                    <Controller
                        name="ministries"
                        control={form.control}
                        render={({ field, fieldState: { error } }) => (
                            <ServicePlanEditor
                                id={`${id}-plan`}
                                availableMinistries={availableMinistries}
                                value={field.value}
                                onChange={field.onChange}
                                initialPlan={series.ministries}
                                mode="series"
                                error={error?.message}
                            />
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
