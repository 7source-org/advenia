"use client";

import { useTranslations } from "next-intl";
import { Controller, useFormContext } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { NewPasswordInput } from "@/lib/auth/schemas";

type NewPasswordFieldsProps = {
    /** What the page calls the password */
    label: string;
    hint?: string;
};

/** A password being chosen and the same one typed again, in a form over `newPasswordSchema` (inside a `FormProvider`). */
export function NewPasswordFields({ label, hint }: NewPasswordFieldsProps) {
    const t = useTranslations("NewPassword");
    const { control } = useFormContext<NewPasswordInput>();
    return (["password", "confirmPassword"] as const).map((name) => {
        const hintId = name === "password" && hint ? `${name}-hint` : undefined;
        return (
            <Controller
                key={name}
                name={name}
                control={control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={name}>{name === "password" ? label : t("confirmPassword")}</FieldLabel>
                        <Input
                            {...field}
                            id={name}
                            type="password"
                            autoComplete="new-password"
                            aria-invalid={fieldState.invalid}
                            aria-describedby={hintId}
                        />
                        {hintId && <FieldDescription id={hintId}>{hint}</FieldDescription>}
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                )}
            />
        );
    });
}
