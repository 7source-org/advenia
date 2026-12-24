"use client";

import type { ComponentProps } from "react";
import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/** The service's codes that belong to one field of its forms; one that is not in the form is told above its buttons. */
export const SERVICE_FIELD_OF_CODE = {
    SERVICE_TIME_NOT_UNIQUE: "startTime",
    INVALID_SERVICE_INTERVAL: "endTime",
} as const;

export function ServiceInput({
    id,
    label,
    error,
    ...input
}: ComponentProps<typeof Input> & {
    id: string;
    label: string;
    error?: { message?: string };
}) {
    return (
        <Field data-invalid={!!error}>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <Input {...input} id={id} aria-invalid={!!error} />
            <FieldError errors={[error]} />
        </Field>
    );
}

export function ServiceNextDay({
    id,
    checked,
    onCheckedChange,
}: {
    id: string;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
}) {
    const t = useTranslations("Services");
    return (
        <Field orientation="horizontal">
            <Checkbox id={id} aria-labelledby={`${id}-label`} checked={checked} onCheckedChange={onCheckedChange} />
            <FieldLabel id={`${id}-label`} htmlFor={id}>
                {t("endsNextDay")}
            </FieldLabel>
        </Field>
    );
}
