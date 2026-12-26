"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup } from "@/components/ui/field";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { authClient } from "@/lib/auth/client";
import { withCallbackUrl } from "@/lib/auth/redirect";
import { type ForgotPasswordInput, forgotPasswordSchema } from "@/lib/auth/schemas";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { AccessCard } from "../access-card";
import { AccessField } from "../access-field";
import { useHydrated } from "../access-input";
import { useCallbackUrl } from "../use-callback-url";
import { AccessResult } from "../access-result";

/** The window of the server's limit on these requests, for a refusal that does not say how long is left. */
const RETRY_AFTER_SECONDS = 60;

export function ForgotPasswordForm() {
    const t = useTranslations("ForgotPassword");
    const authRefusal = useAuthRefusal();
    const signInPage = withCallbackUrl("/sign-in", useCallbackUrl());
    const tValidation = useTranslations("Validation");
    const [sentTo, setSentTo] = useState<string | null>(null);
    const hydrated = useHydrated();
    const schema = useMemo(() => forgotPasswordSchema(tValidation), [tValidation]);
    const form = useForm<ForgotPasswordInput>({ resolver: zodResolver(schema), defaultValues: { email: "" } });

    async function onSubmit({ email }: ForgotPasswordInput) {
        const { error } = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
        if (error) {
            // The server answers alike whether the account exists or not, refusals included (no user enumeration)
            const refusal = authRefusal(error);
            if (refusal.code === "NO_CONNECTION") return applyRefusal(form, refusal);
            const seconds = refusal.retryAfter ?? RETRY_AFTER_SECONDS;
            return applyRefusal(form, { error: error.status === 429 ? t("tooManyRequests", { seconds }) : t("failed") });
        }
        if (sentTo) toast.success(t("sentAgain"));
        setSentTo(email);
    }

    if (sentTo) {
        return (
            <AccessResult title={t("sentTitle")} description={t("sent", { email: sentTo })}>
                <div className="flex flex-col gap-3">
                    <ActionFailure failure={failureOf(form)} />
                    <PendingButton
                        type="button"
                        pending={form.formState.isSubmitting}
                        pendingLabel={t("submitting")}
                        onClick={form.handleSubmit(onSubmit)}>
                        {t("sendAgain")}
                    </PendingButton>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={form.formState.isSubmitting}
                        onClick={() => {
                            form.clearErrors();
                            setSentTo(null);
                        }}>
                        {t("useAnotherEmail")}
                    </Button>
                    <Link href={signInPage} className={buttonVariants({ variant: "link" })}>
                        {t("backToSignIn")}
                    </Link>
                </div>
            </AccessResult>
        );
    }
    return (
        <AccessCard title={t("title")} description={t("description")}>
            <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate>
                <FieldGroup>
                    <AccessField
                        control={form.control}
                        name="email"
                        label={t("email")}
                        type="email"
                        autoComplete="username"
                        // eslint-disable-next-line advenia/no-autofocus -- back from "Use another email", whose button is gone
                        autoFocus={form.formState.isSubmitted}
                    />
                    <ActionFailure failure={failureOf(form)} />
                    <Field>
                        <PendingButton
                            type="submit"
                            pending={form.formState.isSubmitting}
                            pendingLabel={t("submitting")}
                            disabled={!hydrated}
                            className={!hydrated ? "disabled:opacity-100" : undefined}>
                            {t("submit")}
                        </PendingButton>
                        <FieldDescription className="text-center">
                            <Link href={signInPage}>{t("backToSignIn")}</Link>
                        </FieldDescription>
                    </Field>
                </FieldGroup>
            </form>
        </AccessCard>
    );
}
