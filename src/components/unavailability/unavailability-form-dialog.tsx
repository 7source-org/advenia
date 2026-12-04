"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useMemo } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
    /** Saves; true closes the dialog (a failure keeps it open, its toast already shown) */
    onSave: (values: UnavailabilityFormOutput) => Promise<boolean>;
};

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
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md">
                {/* Remounted per opening, so the form starts from the one being edited */}
                {open && (
                    <UnavailabilityForm
                        key={props.initial?.id ?? "new"}
                        onCancel={() => onOpenChange(false)}
                        onClose={() => onOpenChange(false)}
                        {...props}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}

function UnavailabilityForm({
    title,
    description,
    reasonAudience,
    initial,
    onSave,
    onCancel,
    onClose,
}: Omit<UnavailabilityFormDialogProps, "open" | "onOpenChange"> & { onCancel: () => void; onClose: () => void }) {
    const t = useTranslations("Unavailability");
    const tCommon = useTranslations("Common");
    const tValidation = useTranslations("Validation");
    const format = useFormatter();
    const id = useId();
    const schema = useMemo(() => unavailabilityFormSchema(tValidation), [tValidation]);
    const form = useForm<UnavailabilityFormValues, unknown, UnavailabilityFormOutput>({
        resolver: zodResolver(schema),
        defaultValues: valuesOf(initial),
    });
    const [kind, allDay] = useWatch({ control: form.control, name: ["kind", "allDay"] });
    const weekdays = Object.fromEntries(Array.from({ length: 7 }, (_, day) => [day, weekdayName(format, day)]));

    async function onSubmit(values: UnavailabilityFormOutput) {
        if (await onSave(values)) onClose();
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
                                        "rounded-md px-3 py-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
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
                                        <SelectTrigger id={`${id}-weekday`} className="w-full">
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
            <DialogFooter>
                <Button type="button" variant="ghost" onClick={onCancel}>
                    {tCommon("cancel")}
                </Button>
                <Button type="submit" disabled={form.formState.isSubmitting}>
                    {form.formState.isSubmitting ? t("saving") : t("save")}
                </Button>
            </DialogFooter>
        </form>
    );
}
