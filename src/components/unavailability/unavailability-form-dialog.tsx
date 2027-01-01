"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { FormDialog, FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
    REASON_MAX_LENGTH,
    UNAVAILABILITY_KINDS,
    type Unavailability,
    type UnavailabilityFormOutput,
    type UnavailabilityFormValues,
    unavailabilityFormSchema,
} from "@/features/unavailability/schemas";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { cn } from "@/lib/utils";
import { weekdayName } from "./describe-unavailability";

type UnavailabilityFormDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    /** Under the title: what saving does (a Church's holds only there, nothing is declined) */
    description?: string;
    /** Under the reason: who will read it */
    reasonAudience: string;
    /** The one being edited; absent: a new one */
    initial?: Unavailability;
    /** Saves over `initial` as the form opened with it, telling a success itself; a refusal is shown in the dialog */
    onSave: (values: UnavailabilityFormOutput, initial?: Unavailability) => Promise<ConfirmResult>;
};

/** The service's codes that belong to one field of the form. */
const fieldOfCode = {
    UNAVAILABILITY_START_DATE_REQUIRED: "startDate",
    UNAVAILABILITY_END_BEFORE_START: "endDate",
    UNAVAILABILITY_WEEKDAY_REQUIRED: "weekday",
    UNAVAILABILITY_HOURS_INCOMPLETE: "endTime",
    UNAVAILABILITY_HOURS_ORDER: "endTime",
} as const;

const valuesOf = (initial?: Unavailability): UnavailabilityFormValues => ({
    kind: initial?.kind ?? "dates",
    startDate: initial?.kind === "dates" ? initial.startDate : "",
    endDate: initial?.endDate ?? "",
    weekday: initial?.weekday ?? 3,
    allDay: !initial?.startTime,
    startTime: initial?.startTime ?? "",
    endTime: initial?.endTime ?? "",
    reason: initial?.reason ?? "",
});

/**
 * The shared Unavailability form (Settings and the Person dialog): "Dates" or "Every week", the days, "All day" or the
 * hours, and an optional reason with its "no detail needed" hint and who reads it.
 */
export function UnavailabilityFormDialog({ open, onOpenChange, ...props }: UnavailabilityFormDialogProps) {
    return (
        <FormDialog open={open} onOpenChange={onOpenChange} className="sm:max-w-md">
            <UnavailabilityForm {...props} />
        </FormDialog>
    );
}

function UnavailabilityForm({ onSave, ...props }: Omit<UnavailabilityFormDialogProps, "open" | "onOpenChange">) {
    // As they were at the opening: closing clears `initial` in the parent while the dialog still fades out
    const [{ title, description, reasonAudience, initial }] = useState(props);
    const t = useTranslations("Unavailability");
    const tValidation = useTranslations("Validation");
    const format = useFormatter();
    const id = useId();
    const schema = useMemo(() => unavailabilityFormSchema(tValidation), [tValidation]);
    const form = useForm<UnavailabilityFormValues, unknown, UnavailabilityFormOutput>({
        resolver: zodResolver(schema),
        defaultValues: valuesOf(initial),
    });
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });
    const [kind, allDay] = useWatch({ control: form.control, name: ["kind", "allDay"] });
    const weekdays = Object.fromEntries(Array.from({ length: 7 }, (_, day) => [day, weekdayName(format, day)]));

    async function onSubmit(values: UnavailabilityFormOutput) {
        const result = await onSave(values, initial);
        if (result.ok) close();
        else applyRefusal(form, result, fieldOfCode);
    }

    const text = (name: "startDate" | "endDate" | "startTime" | "endTime", label: string, type: "date" | "time", hint?: string) => (
        <Controller
            name={name}
            control={form.control}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
                    <Input {...field} id={`${id}-${name}`} type={type} aria-invalid={fieldState.invalid} />
                    {hint && <FieldDescription>{hint}</FieldDescription>}
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
            )}
        />
    );

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
            <DialogHeader>
                <DialogTitle>{title}</DialogTitle>
                {description && <DialogDescription>{description}</DialogDescription>}
            </DialogHeader>
            <FieldGroup>
                <Controller
                    name="kind"
                    control={form.control}
                    render={({ field }) => (
                        <div role="group" aria-label={t("kind")} className="inline-flex w-fit rounded-lg border p-0.5">
                            {UNAVAILABILITY_KINDS.map((value) => (
                                <button
                                    key={value}
                                    type="button"
                                    aria-pressed={field.value === value}
                                    onClick={() => field.onChange(value)}
                                    className={cn(
                                        "rounded-md px-3 py-1 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                                        field.value === value
                                            ? "bg-primary text-primary-foreground"
                                            : "text-muted-foreground hover:text-foreground",
                                    )}>
                                    {value === "dates" ? t("kindDates") : t("kindWeekly")}
                                </button>
                            ))}
                        </div>
                    )}
                />
                {kind === "dates" ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                        {text("startDate", t("startDate"), "date")}
                        {text("endDate", t("endDate"), "date", t("endDateHint"))}
                    </div>
                ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Controller
                            name="weekday"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor={`${id}-weekday`}>{t("weekday")}</FieldLabel>
                                    <Select items={weekdays} value={field.value} onValueChange={(value) => field.onChange(Number(value))}>
                                        <SelectTrigger
                                            id={`${id}-weekday`}
                                            ref={field.ref}
                                            className="w-full"
                                            aria-invalid={fieldState.invalid}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {Object.entries(weekdays).map(([day, name]) => (
                                                <SelectItem key={day} value={Number(day)}>
                                                    {name}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        {text("endDate", t("weeklyEnd"), "date", t("weeklyEndHint"))}
                    </div>
                )}
                <Controller
                    name="allDay"
                    control={form.control}
                    render={({ field }) => (
                        <Field orientation="horizontal" className="items-center">
                            {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                            <Checkbox
                                id={`${id}-all-day`}
                                aria-labelledby={`${id}-all-day-label`}
                                checked={field.value}
                                onCheckedChange={(checked) => field.onChange(checked === true)}
                            />
                            <FieldLabel id={`${id}-all-day-label`} htmlFor={`${id}-all-day`} className="font-normal">
                                {t("allDayLabel")}
                            </FieldLabel>
                        </Field>
                    )}
                />
                {!allDay && (
                    <div className="grid gap-3 sm:grid-cols-2">
                        {text("startTime", t("startTime"), "time")}
                        {text("endTime", t("endTime"), "time")}
                    </div>
                )}
                <Controller
                    name="reason"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-reason`}>{t("reason")}</FieldLabel>
                            <Textarea
                                {...field}
                                id={`${id}-reason`}
                                autoComplete="off"
                                rows={2}
                                maxLength={REASON_MAX_LENGTH}
                                aria-invalid={fieldState.invalid}
                            />
                            <FieldDescription>
                                {t("reasonHint")} {reasonAudience}
                            </FieldDescription>
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
            </FieldGroup>
            <FormDialogFooter submitLabel={t("save")} failure={failureOf(form)} />
        </form>
    );
}
