"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { authClient } from "@/lib/auth/client";
import { type ChangePasswordInput, changePasswordSchema } from "@/lib/auth/schemas";
import { applyRefusal, failureOf } from "@/lib/form-refusal";

const fields = [
    { name: "currentPassword", autoComplete: "current-password" },
    { name: "newPassword", autoComplete: "new-password" },
    { name: "confirmPassword", autoComplete: "new-password" },
] as const;

// Credentials are Better Auth's own API (/api/auth/*): the form calls it directly, like sign-in does.
export function ChangePasswordForm() {
    const t = useTranslations("Settings");
    const router = useRouter();
    const authRefusal = useAuthRefusal();
    const tValidation = useTranslations("Validation");
    const schema = useMemo(() => changePasswordSchema(tValidation), [tValidation]);
    const form = useForm<ChangePasswordInput>({
        resolver: zodResolver(schema),
        defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
    });

    async function onSubmit({ currentPassword, newPassword }: ChangePasswordInput) {
        const { error } = await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
        if (error) return applyRefusal(form, authRefusal(error), { INVALID_PASSWORD: "currentPassword" });
        toast.success(t("passwordChanged"));
        form.reset();
        router.refresh();
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("passwordTitle")}</CardTitle>
                <CardDescription>{t("passwordDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate>
                    <FieldGroup>
                        {fields.map(({ name, autoComplete }) => (
                            <Controller
                                key={name}
                                name={name}
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor={name}>{t(name)}</FieldLabel>
                                        <Input
                                            {...field}
                                            id={name}
                                            type="password"
                                            autoComplete={autoComplete}
                                            aria-invalid={fieldState.invalid}
                                        />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                        ))}
                        <ActionFailure failure={failureOf(form)} />
                        <Field orientation="horizontal">
                            <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("changingPassword")}>
                                {t("changePassword")}
                            </PendingButton>
                        </Field>
                    </FieldGroup>
                </form>
            </CardContent>
        </Card>
    );
}
