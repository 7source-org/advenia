"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { type Control, Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useFormDialog } from "@/hooks/use-form-dialog";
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
import { DraftDiscardConfirmation, useDraftDiscardConfirmation } from "./draft-discard-confirmation";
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
    const call = useServerAction();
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
        const result = await call(createServiceSeriesAction, churchId, values);
        if (!result.ok) return void toastFailure(result);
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
    const { open, opening, onOpenChange } = useFormDialog();
    const confirmation = useDraftDiscardConfirmation();

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogTrigger render={<Button variant="outline" />}>{t("edit")}</DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
                <EditServiceSeriesForm key={opening} {...props} confirmation={confirmation} onClose={() => onOpenChange(false)} />
            </DialogContent>
            <DraftDiscardConfirmation confirmation={confirmation} />
        </Dialog>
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
    confirmation,
    onClose,
}: EditServiceSeriesDialogProps & { confirmation: ReturnType<typeof useDraftDiscardConfirmation>; onClose: () => void }) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [series] = useState(current);
    const id = useId();
    const defaultEffectiveDate = series.effectiveStartDate > today ? series.effectiveStartDate : today;
    const patternAt = (date: string) => series.patterns.findLast(({ effectiveDate }) => effectiveDate <= date) ?? series.patterns[0];
    const scalarFields = ["name", "weekday", "startTime", "endTime", "endsNextDay"] as const;
    const formValuesAt = (date: string): ServiceSeriesEditFormInput => {
        const pattern = patternAt(date);
        return { ...pattern, effectiveDate: date, ministries: planToInput(pattern.ministries) };
    };
    const form = useForm<ServiceSeriesEditFormInput>({
        resolver: zodResolver(serviceSeriesEditFormSchema(validation)),
        defaultValues: formValuesAt(defaultEffectiveDate),
    });
    const effectiveDate = useWatch({ control: form.control, name: "effectiveDate" });
    const editingPattern = patternAt(effectiveDate);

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
        onClose();
        return { ok: true };
    }

    async function save(values: ServiceSeriesEditFormInput) {
        const result = await submit(values);
        if (!result.ok && result.error) toastFailure(result);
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
            <DialogFooter>
                <Button type="submit" disabled={form.formState.isSubmitting}>
                    {t("save")}
                </Button>
            </DialogFooter>
        </form>
    );
}
