"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useTransition } from "react";
import { Controller, FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { signUp } from "@/lib/auth/client";
import { type SignUpInput, signUpSchema } from "@/lib/auth/schemas";
import { AccessCard } from "../../access-card";
import { NewPasswordFields } from "../../new-password-fields";

const fields = [
    { name: "name", type: "text", autoComplete: "name" },
    { name: "email", type: "email", autoComplete: "email" },
] as const;

export function SignUpForm({ requireVerification }: { requireVerification: boolean }) {
    const t = useTranslations("SignUp");
    const authRefusal = useAuthRefusal();
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    const schema = useMemo(() => signUpSchema(tValidation), [tValidation]);
    const form = useForm<SignUpInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: "", email: "", password: "", confirmPassword: "" },
    });

    // Pending until the next page arrives
    const [pending, start] = useTransition();
    async function submit({ name, email, password }: SignUpInput) {
        const { error } = await signUp.email({ name, email, password });
        if (error) return toastFailure(authRefusal(error));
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
        <AccessCard title={t("title")} description={t("description")}>
            <FormProvider {...form}>
                <form method="post" onSubmit={form.handleSubmit((values) => start(() => submit(values)))} noValidate>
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
                        <NewPasswordFields label={t("password")} />
                        <Field>
                            <PendingButton type="submit" pending={pending} pendingLabel={t("submitting")}>
                                {t("submit")}
                            </PendingButton>
                            <FieldDescription className="text-center">
                                {t("hasAccount")} <Link href="/sign-in">{t("signInLink")}</Link>
                            </FieldDescription>
                        </Field>
                    </FieldGroup>
                </form>
            </FormProvider>
        </AccessCard>
    );
}
