"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { isLostRequest, signIn } from "@/lib/auth/client";
import { safeCallbackUrl } from "@/lib/auth/redirect";
import { type SignInInput, signInSchema } from "@/lib/auth/schemas";
import type { SocialProvider } from "@/lib/auth/constants";

type SignInFormProps = { signUpEnabled: boolean; socialProviders: readonly SocialProvider[] };

const providerLabel = { google: "continueWithGoogle", microsoft: "continueWithMicrosoft", github: "continueWithGithub" } as const;

export function SignInForm({ signUpEnabled, socialProviders }: SignInFormProps) {
    const t = useTranslations("SignIn");
    const tErrors = useTranslations("Errors");
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    const searchParams = useSearchParams();
    const schema = useMemo(() => signInSchema(tValidation), [tValidation]);
    const form = useForm<SignInInput>({
        resolver: zodResolver(schema),
        defaultValues: { email: "", password: "" },
    });

    const callbackUrl = safeCallbackUrl(searchParams.get("callbackUrl"));

    // Social sign-in comes back here with ?error=<code> when it fails (e.g. no account while sign-up is closed)
    const socialError = searchParams.get("error");
    useEffect(() => {
        if (socialError) toast.error(socialError === "signup_disabled" ? t("socialNoAccount") : t("socialFailed"));
    }, [socialError, t]);

    // Only a failure comes back here: otherwise the client leaves for the provider's page
    async function signInWith(provider: SocialProvider) {
        const { error } = await signIn.social({
            provider,
            callbackURL: callbackUrl,
            errorCallbackURL: `/sign-in?callbackUrl=${encodeURIComponent(callbackUrl)}`,
        });
        if (error) toast.error(isLostRequest(error) ? tErrors("noConnection") : t("socialFailed"));
    }

    async function onSubmit(values: SignInInput) {
        const { data, error } = await signIn.email(values);
        if (error) {
            if (isLostRequest(error)) return void toast.error(tErrors("noConnection"));
            const messages: Record<string, string> = {
                EMAIL_NOT_VERIFIED: t("emailNotVerified"),
                BANNED_USER: t("deactivated"),
            };
            toast.error((error.code && messages[error.code]) ?? (error.status === 401 ? t("invalidCredentials") : t("failed")));
            return;
        }
        // Two-factor authentication on: the second step happens on /two-factor
        if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
            router.push(`/two-factor?callbackUrl=${encodeURIComponent(callbackUrl)}`);
            return;
        }
        router.replace(callbackUrl);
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
                        <Controller
                            name="password"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <div className="flex items-center justify-between">
                                        <FieldLabel htmlFor="password">{t("password")}</FieldLabel>
                                        <Link
                                            href="/forgot-password"
                                            className="text-sm text-muted-foreground underline-offset-4 hover:underline">
                                            {t("forgotPassword")}
                                        </Link>
                                    </div>
                                    <Input
                                        {...field}
                                        id="password"
                                        type="password"
                                        autoComplete="current-password"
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

                            {socialProviders.length > 0 && (
                                <>
                                    <FieldSeparator>{t("orContinueWith")}</FieldSeparator>
                                    {socialProviders.map((provider) => (
                                        <Button key={provider} type="button" variant="outline" onClick={() => signInWith(provider)}>
                                            {t(providerLabel[provider])}
                                        </Button>
                                    ))}
                                </>
                            )}

                            {signUpEnabled && (
                                <FieldDescription className="text-center">
                                    {t("noAccount")} <Link href="/sign-up">{t("signUpLink")}</Link>
                                </FieldDescription>
                            )}
                        </Field>
                    </FieldGroup>
                </form>
            </CardContent>
        </Card>
    );
}
