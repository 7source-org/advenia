"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { type Control, Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormDialog, FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
    type CreateServiceSeriesInput,
    type SelectableServiceMinistry,
    type ServiceSeriesEditFormInput,
    type ServiceSeries,
    type ServiceSeriesSuggestion,
    type UpdateServiceSeriesInput,
    createServiceSeriesSchema,
    serviceSeriesEditFormSchema,
} from "@/features/services/schemas";
import { createServiceSeriesAction, updateServiceSeriesAction } from "./actions";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { DraftDiscardConfirmation, useDraftDiscardConfirmation } from "./draft-discard-confirmation";
import { SERVICE_FIELD_OF_CODE, ServiceInput, ServiceNextDay } from "./service-fields";
import { ServicePlanEditor, planToInput, samePlanInput, sameServiceForm } from "./service-plan-editor";

type Choice = ServiceSeriesSuggestion["key"] | "custom";
type WeekdayOption = { value: number; label: string };
type PatternDateField = "effectiveStartDate" | "effectiveDate";

function ServiceSeriesPatternFields<T extends { name: string; weekday: number; startTime: string; endTime: string; endsNextDay: boolean }>({
    control,
    id,
    dateField,
    weekdays,
    onDateChange,
}: {
    control: Control<T>;
    id: string;
    dateField: PatternDateField;
    weekdays: WeekdayOption[];
    onDateChange?: (previous: string, next: string) => void;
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
                        <ServiceInput
                            {...field}
                            id={`${id}-${name}`}
                            label={t(name)}
                            type={type}
                            error={error}
                            value={field.value ?? ""}
                            onChange={(event) => {
                                const next = event.target.value;
                                field.onChange(next);
                                if (name === dateField) onDateChange?.(field.value ?? "", next);
                            }}
                        />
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

type ServiceSeriesDialogProps = {
    churchId: string;
    timeZone: string;
    today: string;
    suggestions: ServiceSeriesSuggestion[];
    weekdays: WeekdayOption[];
    availableMinistries: readonly SelectableServiceMinistry[];
};

export function ServiceSeriesDialog(props: ServiceSeriesDialogProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
            trigger={
                <Button variant="outline">
                    <PlusIcon />
                    {t("newSeries")}
                </Button>
            }>
            <CreateServiceSeriesForm {...props} />
        </FormDialog>
    );
}

function CreateServiceSeriesForm({ churchId, timeZone, today, suggestions, weekdays, availableMinistries }: ServiceSeriesDialogProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [choice, setChoice] = useState<Choice>("custom");
    const id = useId();
    const [initial] = useState<CreateServiceSeriesInput>({
        ...filledBy("custom"),
        effectiveStartDate: today,
        startTime: "",
        endTime: "",
        endsNextDay: false,
        ministries: [],
    });
    const form = useForm<CreateServiceSeriesInput>({
        resolver: zodResolver(createServiceSeriesSchema(validation)),
        defaultValues: initial,
    });
    const values = useWatch({ control: form.control });
    const { close } = useDialogForm({ dirty: !sameServiceForm(values, initial), saving: form.formState.isSubmitting });
    const choices = [
        { value: "custom" as const, label: t("customSeries") },
        ...suggestions.map(({ key }) => ({ value: key, label: t(`suggestions.${key}`) })),
    ];

    /** The name and weekday a choice of "Start from" fills in. */
    function filledBy(value: Choice) {
        const suggestion = suggestions.find(({ key }) => key === value);
        return suggestion ? { name: t(`suggestions.${suggestion.key}`), weekday: suggestion.weekday } : { name: "", weekday: 1 };
    }

    async function submit(values: CreateServiceSeriesInput) {
        const result = await call(createServiceSeriesAction, churchId, values);
        if (!result.ok)
            return applyRefusal(form, result, { ...SERVICE_FIELD_OF_CODE, INVALID_SERIES_EFFECTIVE_DATE: "effectiveStartDate" });
        toast.success(t("seriesCreated"));
        close();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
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
                        const [previous, next] = [filledBy(choice), filledBy(value)];
                        setChoice(value);
                        // What the person changed by hand stays
                        if (form.getValues("name") === previous.name) form.setValue("name", next.name);
                        if (form.getValues("weekday") === previous.weekday) form.setValue("weekday", next.weekday);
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
                render={({ field }) => (
                    <ServicePlanEditor
                        ref={field.ref}
                        id={`${id}-plan`}
                        availableMinistries={availableMinistries}
                        value={field.value ?? []}
                        onChange={field.onChange}
                        mode="series"
                        errors={form.formState.errors.ministries}
                    />
                )}
            />
            <FormDialogFooter submitLabel={t("createSeries")} failure={failureOf(form)} />
        </form>
    );
}

type EditServiceSeriesDialogProps = {
    churchId: string;
    timeZone: string;
    today: string;
    weekdays: WeekdayOption[];
    availableMinistries: readonly SelectableServiceMinistry[];
    series: Pick<ServiceSeries, "id" | "name" | "effectiveStartDate" | "patterns"> & { version: string };
};

export function EditServiceSeriesDialog(props: EditServiceSeriesDialogProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
            trigger={<Button variant="outline">{t("edit")}</Button>}>
            <EditServiceSeriesForm {...props} />
        </FormDialog>
    );
}

/** The dialog's form, over the series as the page had it when the dialog opened. */
function EditServiceSeriesForm({
    churchId,
    timeZone,
    today,
    weekdays,
    availableMinistries,
    series: current,
}: EditServiceSeriesDialogProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [series] = useState(current);
    const id = useId();
    const confirmation = useDraftDiscardConfirmation();
    const defaultEffectiveDate = series.effectiveStartDate > today ? series.effectiveStartDate : today;
    const patternAt = (date: string) => series.patterns.findLast(({ effectiveDate }) => effectiveDate <= date) ?? series.patterns[0];
    const scalarFields = ["name", "weekday", "startTime", "endTime", "endsNextDay"] as const;
    const formValuesAt = (date: string): ServiceSeriesEditFormInput => {
        const pattern = patternAt(date);
        return { ...pattern, effectiveDate: date, ministries: planToInput(pattern.ministries) };
    };
    const initial = formValuesAt(defaultEffectiveDate);
    const form = useForm<ServiceSeriesEditFormInput>({
        resolver: zodResolver(serviceSeriesEditFormSchema(validation)),
        defaultValues: initial,
    });
    const values = useWatch({ control: form.control });
    const { close } = useDialogForm({ dirty: !sameServiceForm(values, initial), saving: form.formState.isSubmitting });
    const editingPattern = patternAt(values.effectiveDate ?? "");

    function handleDateChange(previous: string, next: string) {
        const oldValues = formValuesAt(previous);
        const newValues = formValuesAt(next);
        for (const field of scalarFields) {
            if (form.getValues(field) === oldValues[field]) form.setValue(field, newValues[field]);
        }
        if (samePlanInput(form.getValues("ministries"), oldValues.ministries)) form.setValue("ministries", newValues.ministries);
    }

    async function submit(values: ServiceSeriesEditFormInput, discardDraftIds?: string[]): Promise<ConfirmResult> {
        const baseline = formValuesAt(values.effectiveDate);
        const payload: UpdateServiceSeriesInput = { effectiveDate: values.effectiveDate };
        for (const field of scalarFields) {
            if (values[field] !== baseline[field]) Object.assign(payload, { [field]: values[field] });
        }
        if (!samePlanInput(values.ministries, baseline.ministries)) payload.ministries = values.ministries;
        if (Object.keys(payload).length === 1) return { ok: false, error: validation("serviceEditRequired") };
        if (discardDraftIds) payload.discardDraftIds = discardDraftIds;
        const result = await call(updateServiceSeriesAction, churchId, series.id, payload, series.version);
        if (confirmation.requireConfirmation(result, (ids) => submit(values, ids))) return { ok: false };
        if (!result.ok) return result;
        toast.success(t("seriesUpdated"));
        close();
        return { ok: true };
    }

    async function save(values: ServiceSeriesEditFormInput) {
        const result = await submit(values);
        if (!result.ok) applyRefusal(form, result, { ...SERVICE_FIELD_OF_CODE, INVALID_SERIES_EFFECTIVE_DATE: "effectiveDate" });
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(save)} noValidate className="grid gap-4">
            <DialogHeader>
                <DialogTitle>{t("editSeriesTitle", { name: series.name })}</DialogTitle>
                <DialogDescription>{t("editSeriesDescription", { timeZone })}</DialogDescription>
            </DialogHeader>
            <ServiceSeriesPatternFields
                control={form.control}
                id={id}
                dateField="effectiveDate"
                weekdays={weekdays}
                onDateChange={handleDateChange}
            />
            <Controller
                name="ministries"
                control={form.control}
                render={({ field }) => (
                    <ServicePlanEditor
                        ref={field.ref}
                        id={`${id}-plan`}
                        availableMinistries={availableMinistries}
                        value={field.value}
                        onChange={field.onChange}
                        key={editingPattern.effectiveDate}
                        initialPlan={editingPattern.ministries}
                        mode="series"
                        errors={form.formState.errors.ministries}
                    />
                )}
            />
            <FormDialogFooter submitLabel={t("save")} failure={failureOf(form)} />
            <DraftDiscardConfirmation confirmation={confirmation} />
        </form>
    );
}
