"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { signIn } from "@/lib/auth/client";
import { safeCallbackUrl } from "@/lib/auth/redirect";
import { type SignInInput, signInSchema } from "@/lib/auth/schemas";
import type { SocialProvider } from "@/lib/auth/constants";
import { AccessCard } from "../access-card";

type SignInFormProps = { signUpEnabled: boolean; socialProviders: readonly SocialProvider[] };

const providerLabel = { google: "continueWithGoogle", microsoft: "continueWithMicrosoft", github: "continueWithGithub" } as const;

export function SignInForm({ signUpEnabled, socialProviders }: SignInFormProps) {
    const t = useTranslations("SignIn");
    const authRefusal = useAuthRefusal();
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

    // The browser may keep this page as it was left and show it again on the way back from the provider
    const [leavingTo, setLeavingTo] = useState<SocialProvider>();
    useEffect(() => {
        const back = () => setLeavingTo(undefined);
        window.addEventListener("pageshow", back);
        return () => window.removeEventListener("pageshow", back);
    }, []);

    // Only a failure comes back here: otherwise the client leaves for the provider's page
    async function signInWith(provider: SocialProvider) {
        setLeavingTo(provider);
        const { error } = await signIn.social({
            provider,
            callbackURL: callbackUrl,
            errorCallbackURL: `/sign-in?callbackUrl=${encodeURIComponent(callbackUrl)}`,
        });
        if (!error) return;
        setLeavingTo(undefined);
        const refusal = authRefusal(error);
        toastFailure(refusal.code === "NO_CONNECTION" ? refusal : { error: t("socialFailed") });
    }

    // Pending until the next page arrives
    const [signingIn, startSigningIn] = useTransition();
    async function submit(values: SignInInput) {
        const { data, error } = await signIn.email(values);
        if (error) return toastFailure(authRefusal(error));
        // Two-factor authentication on: the second step happens on /two-factor
        if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
            router.push(`/two-factor?callbackUrl=${encodeURIComponent(callbackUrl)}`);
            return;
        }
        router.replace(callbackUrl);
        router.refresh();
    }

    return (
        <AccessCard title={t("title")} description={t("description")}>
            <form method="post" onSubmit={form.handleSubmit((values) => startSigningIn(() => submit(values)))} noValidate>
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
                        <PendingButton type="submit" pending={signingIn} pendingLabel={t("submitting")} disabled={leavingTo !== undefined}>
                            {t("submit")}
                        </PendingButton>

                        {socialProviders.length > 0 && (
                            <>
                                <FieldSeparator>{t("orContinueWith")}</FieldSeparator>
                                {socialProviders.map((provider) => (
                                    <PendingButton
                                        key={provider}
                                        type="button"
                                        variant="outline"
                                        pending={leavingTo === provider}
                                        disabled={signingIn || leavingTo !== undefined}
                                        onClick={() => signInWith(provider)}>
                                        {t(providerLabel[provider])}
                                    </PendingButton>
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
        </AccessCard>
    );
}
