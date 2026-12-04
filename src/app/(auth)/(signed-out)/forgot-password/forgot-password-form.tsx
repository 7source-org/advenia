"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";
import { type ForgotPasswordInput, forgotPasswordSchema } from "@/lib/auth/schemas";

export function ForgotPasswordForm() {
    const t = useTranslations("ForgotPassword");
    const tValidation = useTranslations("Validation");
    const [sentTo, setSentTo] = useState<string | null>(null);
    const schema = useMemo(() => forgotPasswordSchema(tValidation), [tValidation]);
    const form = useForm<ForgotPasswordInput>({ resolver: zodResolver(schema), defaultValues: { email: "" } });

    async function onSubmit({ email }: ForgotPasswordInput) {
        // Same answer whether the account exists or not (no user enumeration)
        await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
        setSentTo(email);
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("title")}</CardTitle>
                <CardDescription>{sentTo ? t("sent", { email: sentTo }) : t("description")}</CardDescription>
            </CardHeader>
            <CardContent>
                {sentTo ? (
                    <Link href="/sign-in" className={buttonVariants({ variant: "outline", className: "w-full" })}>
                        {t("backToSignIn")}
                    </Link>
                ) : (
                    <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate>
                        <FieldGroup>
                            <Controller
                                name="email"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="email">{t("email")}</FieldLabel>
                                        <Input {...field} id="email" type="email" autoComplete="email" aria-invalid={fieldState.invalid} />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                            <Field>
                                <Button type="submit" disabled={form.formState.isSubmitting}>
                                    {form.formState.isSubmitting ? t("submitting") : t("submit")}
                                </Button>
                                <FieldDescription className="text-center">
                                    <Link href="/sign-in">{t("backToSignIn")}</Link>
                                </FieldDescription>
                            </Field>
                        </FieldGroup>
                    </form>
                )}
            </CardContent>
        </Card>
    );
}
