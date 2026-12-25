"use client";

import { type ReactNode, useId } from "react";
import { useTranslations } from "next-intl";
import { Controller, useFormContext } from "react-hook-form";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// What the forms of a Service and of a series share. Each reads the form around it (`FormProvider`).

/** The service's codes that belong to one field of its forms; one that is not in the form is told above its buttons. */
export const SERVICE_FIELD_OF_CODE = {
    SERVICE_TIME_NOT_UNIQUE: "startTime",
    INVALID_SERVICE_INTERVAL: "endTime",
} as const;

type TextFields = Record<
    "name" | "localDate" | "effectiveStartDate" | "effectiveDate" | "startTime" | "endTime" | "pauseDate" | "resumeDate",
    string
>;

export function ServiceField({
    name,
    label,
    type = "text",
    checks,
    onChange,
}: {
    name: keyof TextFields;
    label: ReactNode;
    type?: "text" | "date" | "time";
    /** Another field that this one can make right or wrong */
    checks?: keyof TextFields;
    onChange?: (previous: string, next: string) => void;
}) {
    const { control } = useFormContext<TextFields>();
    const id = useId();
    return (
        <Controller
            name={name}
            control={control}
            rules={{ deps: checks }}
            render={({ field, fieldState: { error } }) => (
                <Field data-invalid={!!error}>
                    <FieldLabel htmlFor={id}>{label}</FieldLabel>
                    <Input
                        {...field}
                        id={id}
                        type={type}
                        // The name of a Service, not of the person who fills it in
                        autoComplete="off"
                        value={field.value ?? ""}
                        aria-invalid={!!error}
                        onChange={({ target: { value } }) => {
                            const previous = field.value ?? "";
                            field.onChange(value);
                            onChange?.(previous, value);
                        }}
                    />
                    <FieldError errors={[error]} />
                </Field>
            )}
        />
    );
}

/** The start, the end and whether it is on the next day. An end before the start is said beside the end. */
export function ServiceHoursFields() {
    const t = useTranslations("Services");
    const { control } = useFormContext<{ endsNextDay: boolean; endTime: string }>();
    const id = useId();
    return (
        <>
            <ServiceField name="startTime" label={t("startTime")} type="time" checks="endTime" />
            <ServiceField name="endTime" label={t("endTime")} type="time" />
            <Controller
                name="endsNextDay"
                control={control}
                rules={{ deps: "endTime" }}
                render={({ field }) => (
                    <Field orientation="horizontal">
                        {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                        <Checkbox id={id} aria-labelledby={`${id}-label`} checked={field.value} onCheckedChange={field.onChange} />
                        <FieldLabel id={`${id}-label`} htmlFor={id}>
                            {t("endsNextDay")}
                        </FieldLabel>
                    </Field>
                )}
            />
        </>
    );
}

export type WeekdayOption = { value: number; label: string };

export function WeekdayField({ weekdays }: { weekdays: WeekdayOption[] }) {
    const t = useTranslations("Services");
    const { control } = useFormContext<{ weekday: number }>();
    const id = useId();
    return (
        <Controller
            name="weekday"
            control={control}
            render={({ field }) => (
                <Field>
                    <FieldLabel htmlFor={id}>{t("weekday")}</FieldLabel>
                    <Select items={weekdays} value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id={id} className="w-full">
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
    );
}
