"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { authClient } from "@/lib/auth/client";
import { PASSWORD_MIN_LENGTH, type NewPasswordInput, newPasswordSchema } from "@/lib/auth/schemas";

const fields = [
    { name: "password", labelKey: "password" },
    { name: "confirmPassword", labelKey: "confirmPassword" },
] as const;

type ResetPasswordFormProps = {
    token: string | null;
    invite: boolean;
    /** The e-mail of the login signed in on this browser, if any: not always the one whose password the link sets */
    signedInAs: string | null;
    /** The Welcome phrase, under the card while the link is valid: one that is not only explains itself */
    welcome: ReactNode;
};

export function ResetPasswordForm({ token, invite, signedInAs, welcome }: ResetPasswordFormProps) {
    const t = useTranslations("ResetPassword");
    const authRefusal = useAuthRefusal();
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    const [invalid, setInvalid] = useState(!token);
    const schema = useMemo(() => newPasswordSchema(tValidation), [tValidation]);
    const form = useForm<NewPasswordInput>({ resolver: zodResolver(schema), defaultValues: { password: "", confirmPassword: "" } });

    async function onSubmit({ password }: NewPasswordInput) {
        const { error } = await authClient.resetPassword({ newPassword: password, token: token ?? "" });
        if (error) {
            const refusal = authRefusal(error);
            return refusal.code === "NO_CONNECTION" ? toastFailure(refusal) : setInvalid(true);
        }
        // Saving ends the sessions of the link's login. One still open is another login's: `/sign-in` takes it home
        const session = signedInAs ? (await authClient.getSession()).data : null;
        toast.success(session ? t("successSignedIn", { email: session.user.email }) : t("success"));
        router.replace("/sign-in");
    }

    return (
        <>
            <Card>
                <CardHeader>
                    <CardTitle>{invite ? t("titleInvite") : t("title")}</CardTitle>
                    <CardDescription>{invalid ? t("invalidLink") : t("description", { min: PASSWORD_MIN_LENGTH })}</CardDescription>
                </CardHeader>
                <CardContent>
                    {invalid ? (
                        <Link href="/forgot-password" className={buttonVariants({ className: "w-full" })}>
                            {t("requestNew")}
                        </Link>
                    ) : (
                        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate>
                            <FieldGroup>
                                {signedInAs && (
                                    <p className="text-sm break-words text-muted-foreground">
                                        {t("signedInAs", { email: signedInAs })} {t("signedInNote")}
                                    </p>
                                )}
                                {fields.map(({ name, labelKey }) => (
                                    <Controller
                                        key={name}
                                        name={name}
                                        control={form.control}
                                        render={({ field, fieldState }) => (
                                            <Field data-invalid={fieldState.invalid}>
                                                <FieldLabel htmlFor={name}>{t(labelKey)}</FieldLabel>
                                                <Input
                                                    {...field}
                                                    id={name}
                                                    type="password"
                                                    autoComplete="new-password"
                                                    aria-invalid={fieldState.invalid}
                                                />
                                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                            </Field>
                                        )}
                                    />
                                ))}
                                <Button type="submit" disabled={form.formState.isSubmitting}>
                                    {form.formState.isSubmitting ? t("submitting") : t("submit")}
                                </Button>
                            </FieldGroup>
                        </form>
                    )}
                </CardContent>
            </Card>
            {!invalid && welcome}
        </>
    );
}
