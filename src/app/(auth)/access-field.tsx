"use client";

import type { ComponentProps, ReactNode } from "react";
import { type Control, Controller, type FieldPathByValue, type FieldValues } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { AccessInput } from "./access-input";

type AccessFieldProps<T extends FieldValues, Output> = {
    control: Control<T, unknown, Output>;
    /** Also the control's `id` */
    name: FieldPathByValue<T, string>;
    label: string;
    /** Beside the label, such as "Forgot password?" */
    aside?: ReactNode;
    hint?: string;
    /** Below the field, after its error */
    children?: ReactNode;
} & Pick<ComponentProps<typeof AccessInput>, "type" | "autoComplete" | "autoFocus">;

/** A field of the access pages' forms, with its label and its error. */
export function AccessField<T extends FieldValues, Output>({
    control,
    name,
    label,
    aside,
    hint,
    children,
    ...input
}: AccessFieldProps<T, Output>) {
    const hintId = hint && `${name}-hint`;
    return (
        <Controller
            name={name}
            control={control}
            render={({ field: { onChange, ...field }, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <div className="flex items-center justify-between">
                        <FieldLabel htmlFor={name}>{label}</FieldLabel>
                        {aside}
                    </div>
                    <AccessInput
                        {...input}
                        {...field}
                        id={name}
                        onValueChange={onChange}
                        aria-invalid={fieldState.invalid}
                        aria-describedby={hintId}
                    />
                    {hint && <FieldDescription id={hintId}>{hint}</FieldDescription>}
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    {children}
                </Field>
            )}
        />
    );
}
