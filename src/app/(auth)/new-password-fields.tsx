"use client";

import { useTranslations } from "next-intl";
import { useFormContext } from "react-hook-form";
import type { NewPasswordInput } from "@/lib/auth/schemas";
import { AccessField } from "./access-field";

type NewPasswordFieldsProps = {
    /** What the page calls the password */
    label: string;
    hint?: string;
};

/** A password being chosen and the same one typed again, in a form over `newPasswordSchema` (inside a `FormProvider`). */
export function NewPasswordFields({ label, hint }: NewPasswordFieldsProps) {
    const t = useTranslations("NewPassword");
    const { control } = useFormContext<NewPasswordInput>();
    const input = { control, type: "password", autoComplete: "new-password" };
    return (
        <>
            <AccessField {...input} name="password" label={label} hint={hint} />
            <AccessField {...input} name="confirmPassword" label={t("confirmPassword")} />
        </>
    );
}
