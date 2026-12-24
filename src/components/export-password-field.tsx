"use client";

import { useTranslations } from "next-intl";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { CHURCH_EXPORT_PASSWORD_MIN_LENGTH } from "@/features/church-transfer/schemas";

type ExportPasswordFieldProps = React.ComponentProps<typeof Input> & {
    id: string;
    /** The password, or the same one typed again: with a mistake in it nobody could open the file */
    name: "password" | "confirmPassword";
    error?: string;
};

/** One of the two fields of a Church export's password; `exportPasswordFormSchema` has their rules. */
export function ExportPasswordField({ id, name, error, ...input }: ExportPasswordFieldProps) {
    const t = useTranslations("ChurchExport");
    const hint = name === "password";
    return (
        <Field data-invalid={!!error}>
            <FieldLabel htmlFor={id}>{t(name)}</FieldLabel>
            <Input
                {...input}
                id={id}
                name={name}
                type="password"
                autoComplete="new-password"
                aria-invalid={!!error}
                aria-describedby={hint ? `${id}-description` : undefined}
            />
            {hint && (
                <FieldDescription id={`${id}-description`}>
                    {t("passwordHint", { min: CHURCH_EXPORT_PASSWORD_MIN_LENGTH })}
                </FieldDescription>
            )}
            {error && <FieldError>{error}</FieldError>}
        </Field>
    );
}
