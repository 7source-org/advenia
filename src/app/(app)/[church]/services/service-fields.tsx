"use client";

import type { ComponentProps } from "react";
import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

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
            <Input {...input} id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} />
            <FieldError id={`${id}-error`} errors={[error]} />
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
