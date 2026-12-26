"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { FieldGroup } from "@/components/ui/field";
import { PASSWORD_MIN_LENGTH, type NewPasswordInput, newPasswordSchema } from "@/lib/auth/schemas";
import { useHydrated } from "../../access-input";
import { NewPasswordFields } from "../../new-password-fields";
import { NoticeChanged } from "./notice-changed";
import { type Accepting, useAcceptInvitation } from "./use-accept-invitation";

/** Nobody has a login with the invitee's e-mail: accepting creates it, with the password chosen here. */
export function AcceptWithPasswordForm({ email, ...accepting }: Accepting & { email: string }) {
    const t = useTranslations("Invitation");
    const tValidation = useTranslations("Validation");
    const { accept, pending, noticeChanges, failure } = useAcceptInvitation(accepting);
    const schema = useMemo(() => newPasswordSchema(tValidation), [tValidation]);
    const hydrated = useHydrated();
    const form = useForm<NewPasswordInput>({ resolver: zodResolver(schema), defaultValues: { password: "", confirmPassword: "" } });
    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(({ password }) => accept(password))} noValidate>
                {/* Tells a password manager whose password it is; people read the e-mail above */}
                <input type="email" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden className="sr-only" />
                <FieldGroup>
                    <NewPasswordFields label={t("password")} hint={t("passwordHint", { min: PASSWORD_MIN_LENGTH })} />
                    <NoticeChanged times={noticeChanges} consent={accepting.consent} whatChanged={accepting.whatChanged} />
                    <ActionFailure failure={failure} />
                    <PendingButton
                        type="submit"
                        pending={pending}
                        pendingLabel={t("accepting")}
                        disabled={!hydrated}
                        className={!hydrated ? "disabled:opacity-100" : undefined}>
                        {t("accept")}
                    </PendingButton>
                </FieldGroup>
            </form>
        </FormProvider>
    );
}
