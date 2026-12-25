"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useMemo, useState, useTransition } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { buttonVariants } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { authClient } from "@/lib/auth/client";
import { PASSWORD_MIN_LENGTH, type NewPasswordInput, newPasswordSchema } from "@/lib/auth/schemas";
import { AccessCard, LinkUnavailable } from "../access-card";
import { NewPasswordFields } from "../new-password-fields";

/** A password link that is not valid, known on opening it or only when the password is sent. */
export function PasswordLinkUnavailable({ title }: { title: string }) {
    const t = useTranslations("ResetPassword");
    return (
        <LinkUnavailable title={title} description={t("invalidLink")}>
            <Link href="/forgot-password" className={buttonVariants()}>
                {t("requestNew")}
            </Link>
        </LinkUnavailable>
    );
}

type ResetPasswordFormProps = {
    token: string;
    title: string;
    /** The e-mail of the login signed in on this browser, if any: not always the one whose password the link sets */
    signedInAs: string | null;
    /** The Welcome phrase, under the card while the link is valid: one that is not only explains itself */
    welcome: ReactNode;
};

export function ResetPasswordForm({ token, title, signedInAs, welcome }: ResetPasswordFormProps) {
    const t = useTranslations("ResetPassword");
    const authRefusal = useAuthRefusal();
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    // Pending until the next page arrives
    const [pending, start] = useTransition();
    const [refused, setRefused] = useState(false);
    const schema = useMemo(() => newPasswordSchema(tValidation), [tValidation]);
    const form = useForm<NewPasswordInput>({ resolver: zodResolver(schema), defaultValues: { password: "", confirmPassword: "" } });

    async function submit({ password }: NewPasswordInput) {
        const { error } = await authClient.resetPassword({ newPassword: password, token });
        if (error) {
            const refusal = authRefusal(error);
            return refusal.code === "NO_CONNECTION" ? toastFailure(refusal) : setRefused(true);
        }
        // Saving ends the sessions of the link's login. One still open is another login's: `/sign-in` takes it home
        const session = signedInAs ? (await authClient.getSession()).data : null;
        toast.success(session ? t("successSignedIn", { email: session.user.email }) : t("success"));
        router.replace("/sign-in");
    }

    if (refused) return <PasswordLinkUnavailable title={title} />;

    return (
        <>
            <AccessCard title={title} description={t("description", { min: PASSWORD_MIN_LENGTH })}>
                <FormProvider {...form}>
                    <form method="post" onSubmit={form.handleSubmit((values) => start(() => submit(values)))} noValidate>
                        <FieldGroup>
                            {signedInAs && (
                                <p className="text-sm break-words text-muted-foreground">
                                    {t("signedInAs", { email: signedInAs })} {t("signedInNote")}
                                </p>
                            )}
                            <NewPasswordFields label={t("password")} />
                            <PendingButton type="submit" pending={pending} pendingLabel={t("submitting")}>
                                {t("submit")}
                            </PendingButton>
                        </FieldGroup>
                    </form>
                </FormProvider>
            </AccessCard>
            {welcome}
        </>
    );
}
