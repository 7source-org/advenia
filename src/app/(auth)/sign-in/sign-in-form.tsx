"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldDescription, FieldGroup, FieldSeparator } from "@/components/ui/field";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { signIn } from "@/lib/auth/client";
import { withCallbackUrl } from "@/lib/auth/redirect";
import { type SignInInput, signInSchema } from "@/lib/auth/schemas";
import type { SocialProvider } from "@/lib/auth/constants";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { AccessCard } from "../access-card";
import { AccessField } from "../access-field";
import { useHydrated } from "../access-input";
import { useCallbackUrl } from "../use-callback-url";
import { useArrival } from "./use-arrival";

type SignInFormProps = { signUpEnabled: boolean; socialProviders: readonly SocialProvider[] };

const providerLabel = { google: "continueWithGoogle", microsoft: "continueWithMicrosoft", github: "continueWithGithub" } as const;

export function SignInForm({ signUpEnabled, socialProviders }: SignInFormProps) {
    const t = useTranslations("SignIn");
    const authRefusal = useAuthRefusal();
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    const schema = useMemo(() => signInSchema(tValidation), [tValidation]);
    const form = useForm<SignInInput>({
        resolver: zodResolver(schema),
        defaultValues: { email: "", password: "" },
    });
    const callbackUrl = useCallbackUrl();
    const arrival = useArrival();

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
        arrival.forget();
        form.clearErrors("root");
        const { error } = await signIn.social({
            provider,
            callbackURL: callbackUrl,
            errorCallbackURL: withCallbackUrl("/sign-in", callbackUrl),
        });
        if (!error) return;
        setLeavingTo(undefined);
        const refusal = authRefusal(error);
        const explained = refusal.code === "NO_CONNECTION" || refusal.code === "TOO_MANY_REQUESTS";
        applyRefusal(form, explained ? refusal : { error: t("socialFailed") });
    }

    // Pending until the next page arrives
    const [signingIn, startSigningIn] = useTransition();
    const hydrated = useHydrated();
    async function submit(values: SignInInput) {
        const { data, error } = await signIn.email(values);
        if (error) {
            const refusal = authRefusal(error);
            applyRefusal(form, refusal);
            // Which of the two is wrong is not said: the password is the one to type again
            if (refusal.code === "INVALID_EMAIL_OR_PASSWORD") form.setFocus("password");
            return;
        }
        // Two-factor authentication on: the second step happens on /two-factor
        if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
            router.push(withCallbackUrl("/two-factor", callbackUrl));
            return;
        }
        router.replace(callbackUrl);
        router.refresh();
    }
    function start(values: SignInInput) {
        // Outside the transition, which would keep the old message until the next page
        arrival.forget();
        startSigningIn(() => submit(values));
    }

    return (
        <AccessCard title={t("title")} description={t("description")}>
            <form method="post" onSubmit={form.handleSubmit(start)} noValidate>
                <FieldGroup>
                    <AccessField control={form.control} name="email" label={t("email")} type="email" autoComplete="username" />
                    <AccessField
                        control={form.control}
                        name="password"
                        label={t("password")}
                        type="password"
                        autoComplete="current-password"
                        aside={
                            <Link
                                href={withCallbackUrl("/forgot-password", callbackUrl)}
                                className="text-sm text-muted-foreground underline-offset-4 hover:underline">
                                {t("forgotPassword")}
                            </Link>
                        }
                    />
                    <ActionFailure failure={failureOf(form) ?? arrival.failure} />
                    <Field>
                        <PendingButton
                            type="submit"
                            pending={signingIn}
                            pendingLabel={t("submitting")}
                            disabled={leavingTo !== undefined || !hydrated}
                            className={!hydrated ? "disabled:opacity-100" : undefined}>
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
                                {t("noAccount")} <Link href={withCallbackUrl("/sign-up", callbackUrl)}>{t("signUpLink")}</Link>
                            </FieldDescription>
                        )}
                    </Field>
                </FieldGroup>
            </form>
        </AccessCard>
    );
}
