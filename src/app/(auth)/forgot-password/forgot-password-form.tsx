"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { authClient } from "@/lib/auth/client";
import { type ForgotPasswordInput, forgotPasswordSchema } from "@/lib/auth/schemas";

/** The window of the server's limit on these requests, for a refusal that does not say how long is left. */
const RETRY_AFTER_SECONDS = 60;

export function ForgotPasswordForm() {
    const t = useTranslations("ForgotPassword");
    const authRefusal = useAuthRefusal();
    const tValidation = useTranslations("Validation");
    const [sentTo, setSentTo] = useState<string | null>(null);
    const schema = useMemo(() => forgotPasswordSchema(tValidation), [tValidation]);
    const form = useForm<ForgotPasswordInput>({ resolver: zodResolver(schema), defaultValues: { email: "" } });

    async function onSubmit({ email }: ForgotPasswordInput) {
        let retryAfter = RETRY_AFTER_SECONDS;
        const { error } = await authClient.requestPasswordReset(
            { email, redirectTo: "/reset-password" },
            { onError: ({ response }) => void (retryAfter = Number(response.headers.get("x-retry-after")) || RETRY_AFTER_SECONDS) },
        );
        if (error) {
            // The server answers alike whether the account exists or not, refusals included (no user enumeration)
            const refusal = authRefusal(error);
            if (refusal.code === "NO_CONNECTION") return toastFailure(refusal);
            return void toast.error(error.status === 429 ? t("tooManyRequests", { seconds: retryAfter }) : t("failed"));
        }
        if (sentTo) toast.success(t("sentAgain"));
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
                    <div className="flex flex-col gap-3">
                        <Button type="button" disabled={form.formState.isSubmitting} onClick={form.handleSubmit(onSubmit)}>
                            {form.formState.isSubmitting ? t("submitting") : t("sendAgain")}
                        </Button>
                        <Button type="button" variant="outline" disabled={form.formState.isSubmitting} onClick={() => setSentTo(null)}>
                            {t("useAnotherEmail")}
                        </Button>
                        <Link href="/sign-in" className={buttonVariants({ variant: "link" })}>
                            {t("backToSignIn")}
                        </Link>
                    </div>
                ) : (
                    <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate>
                        <FieldGroup>
                            <Controller
                                name="email"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="email">{t("email")}</FieldLabel>
                                        <Input
                                            {...field}
                                            id="email"
                                            type="email"
                                            autoComplete="email"
                                            // Back from "Use another email", whose button is gone
                                            autoFocus={form.formState.isSubmitted}
                                            aria-invalid={fieldState.invalid}
                                        />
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
