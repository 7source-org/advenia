"use client";

import { useId } from "react";
import { type Control, Controller, type FieldPath, type FieldValues } from "react-hook-form";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/** What a field of the settings holds: no browser corrects, completes or capitalizes a code, an address or a number */
const kinds = {
    code: { spellCheck: false, autoCapitalize: "none", autoComplete: "off" },
    url: { type: "url", spellCheck: false, autoComplete: "off" },
    whole: { inputMode: "numeric", autoComplete: "off" },
    decimal: { inputMode: "decimal", autoComplete: "off" },
    /** Never filled with the saved one, which the browser does not receive */
    secret: { type: "password", autoComplete: "new-password" },
} as const satisfies Record<string, React.ComponentProps<typeof Input>>;

type FieldOf<T extends FieldValues> = {
    // Any output: the form's schema turns the typed texts into the contract's values
    control: Control<T, unknown, unknown>;
    name: FieldPath<T>;
    label: string;
};

type SettingFieldProps<T extends FieldValues> = Omit<React.ComponentProps<typeof Input>, "form" | "name"> &
    FieldOf<T> & {
        kind: keyof typeof kinds;
        hint?: React.ReactNode;
    };

/** One field of a settings form with its label, its hint and its error beside it. A number is a text, read by `numberText`. */
export function SettingField<T extends FieldValues>({ control, name, label, kind, hint, ...input }: SettingFieldProps<T>) {
    const id = useId();
    return (
        <Controller
            control={control as Control<T>}
            name={name}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={id}>{label}</FieldLabel>
                    <Input
                        {...kinds[kind]}
                        {...input}
                        {...field}
                        id={id}
                        aria-invalid={fieldState.invalid}
                        aria-describedby={hint ? `${id}-hint` : undefined}
                    />
                    {hint && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
                    <FieldError errors={[fieldState.error]} />
                </Field>
            )}
        />
    );
}

/** Turns one thing on or off, with its error beside it. */
export function SettingSwitch<T extends FieldValues>({ control, name, label }: FieldOf<T>) {
    const id = useId();
    return (
        <Controller
            control={control as Control<T>}
            name={name}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id={id}
                            ref={field.ref}
                            aria-labelledby={`${id}-label`}
                            aria-invalid={fieldState.invalid}
                            checked={field.value === true}
                            onCheckedChange={(checked) => field.onChange(checked === true)}
                            onBlur={field.onBlur}
                        />
                        <FieldLabel id={`${id}-label`} htmlFor={id}>
                            {label}
                        </FieldLabel>
                    </div>
                    <FieldError errors={[fieldState.error]} />
                </Field>
            )}
        />
    );
}
