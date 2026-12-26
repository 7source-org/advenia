"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useTransition } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldDescription, FieldGroup } from "@/components/ui/field";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { signUp } from "@/lib/auth/client";
import { withCallbackUrl } from "@/lib/auth/redirect";
import { type SignUpInput, signUpSchema } from "@/lib/auth/schemas";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { AccessCard } from "../../access-card";
import { AccessField } from "../../access-field";
import { useHydrated } from "../../access-input";
import { NewPasswordFields } from "../../new-password-fields";
import { useCallbackUrl } from "../../use-callback-url";

export function SignUpForm({ requireVerification }: { requireVerification: boolean }) {
    const t = useTranslations("SignUp");
    const authRefusal = useAuthRefusal();
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    const callbackUrl = useCallbackUrl();
    const signInPage = withCallbackUrl("/sign-in", callbackUrl);
    const schema = useMemo(() => signUpSchema(tValidation), [tValidation]);
    const form = useForm<SignUpInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: "", email: "", password: "", confirmPassword: "" },
    });

    // Pending until the next page arrives
    const [pending, start] = useTransition();
    const hydrated = useHydrated();
    async function submit({ name, email, password }: SignUpInput) {
        const { error } = await signUp.email({ name, email, password });
        if (error) return applyRefusal(form, authRefusal(error), { USER_ALREADY_EXISTS: "email" });
        if (requireVerification) {
            // No session until the e-mail is confirmed: the link in the e-mail signs the user in
            toast.success(t("checkInbox"), { duration: 10_000 });
            router.replace(signInPage);
            return;
        }
        toast.success(t("success"));
        router.replace(callbackUrl);
        router.refresh();
    }

    return (
        <AccessCard title={t("title")} description={t("description")}>
            <FormProvider {...form}>
                <form method="post" onSubmit={form.handleSubmit((values) => start(() => submit(values)))} noValidate>
                    <FieldGroup>
                        <AccessField control={form.control} name="name" label={t("name")} type="text" autoComplete="name" />
                        <AccessField control={form.control} name="email" label={t("email")} type="email" autoComplete="username">
                            {/* The only refusal about this field: the address has an account */}
                            {form.formState.errors.email?.type === "refusal" && (
                                <FieldDescription>
                                    <Link href={signInPage}>{t("signInInstead")}</Link>
                                </FieldDescription>
                            )}
                        </AccessField>
                        <NewPasswordFields label={t("password")} />
                        <ActionFailure failure={failureOf(form)} />
                        <Field>
                            <PendingButton
                                type="submit"
                                pending={pending}
                                pendingLabel={t("submitting")}
                                disabled={!hydrated}
                                className={!hydrated ? "disabled:opacity-100" : undefined}>
                                {t("submit")}
                            </PendingButton>
                            <FieldDescription className="text-center">
                                {t("hasAccount")} <Link href={signInPage}>{t("signInLink")}</Link>
                            </FieldDescription>
                        </Field>
                    </FieldGroup>
                </form>
            </FormProvider>
        </AccessCard>
    );
}
