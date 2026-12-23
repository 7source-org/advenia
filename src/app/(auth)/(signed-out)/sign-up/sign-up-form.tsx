"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { isLostRequest, signUp } from "@/lib/auth/client";
import { type SignUpInput, signUpSchema } from "@/lib/auth/schemas";

const fields = [
    { name: "name", type: "text", autoComplete: "name" },
    { name: "email", type: "email", autoComplete: "email" },
    { name: "password", type: "password", autoComplete: "new-password" },
    { name: "confirmPassword", type: "password", autoComplete: "new-password" },
] as const;

export function SignUpForm({ requireVerification }: { requireVerification: boolean }) {
    const t = useTranslations("SignUp");
    const tErrors = useTranslations("Errors");
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    const schema = useMemo(() => signUpSchema(tValidation), [tValidation]);
    const form = useForm<SignUpInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: "", email: "", password: "", confirmPassword: "" },
    });

    async function onSubmit({ name, email, password }: SignUpInput) {
        const { error } = await signUp.email({ name, email, password });
        if (error) {
            if (isLostRequest(error)) return void toast.error(tErrors("noConnection"));
            toast.error(error.code === "USER_ALREADY_EXISTS" ? t("emailTaken") : t("failed"));
            return;
        }
        if (requireVerification) {
            // No session until the e-mail is confirmed: the link in the e-mail signs the user in
            toast.success(t("checkInbox"), { duration: 10_000 });
            router.replace("/sign-in");
            return;
        }
        toast.success(t("success"));
        router.replace("/");
        router.refresh();
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("title")}</CardTitle>
                <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate>
                    <FieldGroup>
                        {fields.map(({ name, type, autoComplete }) => (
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
                                            type={type}
                                            autoComplete={autoComplete}
                                            aria-invalid={fieldState.invalid}
                                        />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                        ))}
                        <Field>
                            <Button type="submit" disabled={form.formState.isSubmitting}>
                                {form.formState.isSubmitting ? t("submitting") : t("submit")}
                            </Button>
                            <FieldDescription className="text-center">
                                {t("hasAccount")} <Link href="/sign-in">{t("signInLink")}</Link>
                            </FieldDescription>
                        </Field>
                    </FieldGroup>
                </form>
            </CardContent>
        </Card>
    );
}
