"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { InvitationDetails } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { signOut } from "@/lib/auth/client";
import { PASSWORD_MIN_LENGTH, type NewPasswordInput, newPasswordSchema } from "@/lib/auth/schemas";
import { acceptInvitationAction, declineInvitationAction } from "./actions";

const fields = [
    { name: "password", labelKey: "password" },
    { name: "confirmPassword", labelKey: "confirmPassword" },
] as const;

/** A link that no longer opens an Invitation: expired, or used, replaced, cancelled or declined. */
export function InvitationGone({ reason }: { reason: "expired" | "invalid" | "declined" }) {
    const t = useTranslations("Invitation");
    return (
        <Card>
            <CardHeader>
                <CardTitle>
                    <h1>{t(`${reason}Title`)}</h1>
                </CardTitle>
                <CardDescription>{t(`${reason}Description`)}</CardDescription>
            </CardHeader>
        </Card>
    );
}

type InvitationCardProps = {
    token: string;
    invitation: InvitationDetails;
    /** The e-mail of the login signed in on this browser, if any */
    signedInAs: string | null;
    /** Whether that login is the invitee's (the e-mail's): it may accept */
    signedInAsInvitee: boolean;
};

/**
 * The Invitation: who invites to which Church, then Accept or Decline. With no login for the e-mail, accepting takes a
 * new password; with one, it takes that login's session: sign in, or sign out of another account first.
 */
export function InvitationCard({ token, invitation, signedInAs, signedInAsInvitee }: InvitationCardProps) {
    const t = useTranslations("Invitation");
    const authRefusal = useAuthRefusal();
    const tValidation = useTranslations("Validation");
    const format = useFormatter();
    const router = useRouter();
    const call = useServerAction();
    const [declined, setDeclined] = useState(false);
    const [confirmDecline, setConfirmDecline] = useState(false);
    const schema = useMemo(() => newPasswordSchema(tValidation), [tValidation]);
    const form = useForm<NewPasswordInput>({ resolver: zodResolver(schema), defaultValues: { password: "", confirmPassword: "" } });

    const [busy, setBusy] = useState(false);

    async function accept({ password }: Partial<NewPasswordInput> = {}) {
        const result = await call(acceptInvitationAction, token, {
            password,
            ...(invitation.notice &&
                !invitation.minor && { consent: { version: invitation.notice.version, language: invitation.notice.language } }),
        });
        if (!result.ok) {
            if (result.code === "CHURCH_LOGIN_EXISTS") {
                // The login already has the Church: the Invitation was cancelled, so the link now shows it dead
                toast.error(t("alreadyLinked", { church: invitation.churchName }));
                // eslint-disable-next-line advenia/refresh-with-reason -- a refused action revalidates nothing
                router.refresh();
                return;
            }
            toastFailure(result);
            return;
        }
        toast.success(t("accepted", { church: invitation.churchName }));
        router.replace(`/${result.data.slug}`);
        // eslint-disable-next-line advenia/refresh-with-reason -- the Church's page may be in another language than this one
        router.refresh();
    }

    async function decline() {
        const result = await call(declineInvitationAction, token);
        if (result.ok) setDeclined(true);
        return result;
    }

    async function acceptWithLogin() {
        setBusy(true);
        try {
            await accept();
        } finally {
            setBusy(false);
        }
    }

    async function signOutOfOther() {
        setBusy(true);
        try {
            const { error } = await signOut();
            if (error) {
                const refusal = authRefusal(error);
                toastFailure(refusal.code === "NO_CONNECTION" ? refusal : { error: t("signOutFailed") });
                return;
            }
            // eslint-disable-next-line advenia/refresh-with-reason -- signing out is no action
            router.refresh();
        } finally {
            setBusy(false);
        }
    }

    if (declined) return <InvitationGone reason="declined" />;

    const here = `/invitation/${encodeURIComponent(token)}`;

    const expires = format.dateTime(invitation.expiresAt, "tableTime");
    return (
        <Card>
            <CardHeader>
                <CardTitle>
                    <h1>{t("title", { church: invitation.churchName })}</h1>
                </CardTitle>
                <CardDescription>
                    {invitation.inviterName
                        ? t("invitedBy", { inviter: invitation.inviterName, church: invitation.churchName })
                        : t("invitedByChurch", { church: invitation.churchName })}{" "}
                    {t("expires", { date: expires })}
                </CardDescription>
            </CardHeader>
            <CardContent>
                <FieldGroup>
                    <dl className="grid gap-1 text-sm">
                        <dt className="text-muted-foreground">{t("name")}</dt>
                        <dd className="font-medium">{invitation.name}</dd>
                        <dt className="text-muted-foreground">{t("email")}</dt>
                        <dd className="font-medium">{invitation.email}</dd>
                    </dl>
                    {invitation.notice && (
                        <>
                            <PrivacyNoticeView notice={invitation.notice} collapseLabel={t("readNotice")} />
                            {!invitation.minor && <p className="text-sm text-muted-foreground">{t("acceptanceConsent")}</p>}
                        </>
                    )}
                    {invitation.hasLogin ? (
                        signedInAsInvitee ? (
                            <>
                                <p className="text-sm text-muted-foreground">{t("acceptAs", { email: invitation.email })}</p>
                                <Button type="button" disabled={busy} onClick={acceptWithLogin}>
                                    {busy ? t("accepting") : t("acceptWithLogin")}
                                </Button>
                            </>
                        ) : signedInAs ? (
                            <>
                                <p className="text-sm text-muted-foreground">
                                    {t("signedInAsOther", { current: signedInAs, email: invitation.email })}
                                </p>
                                <Button type="button" disabled={busy} onClick={signOutOfOther}>
                                    {t("signOut")}
                                </Button>
                            </>
                        ) : (
                            <>
                                <p className="text-sm text-muted-foreground">{t("hasLogin", { email: invitation.email })}</p>
                                <Link href={`/sign-in?callbackUrl=${encodeURIComponent(here)}`} className={buttonVariants()}>
                                    {t("signIn")}
                                </Link>
                            </>
                        )
                    ) : (
                        <form method="post" onSubmit={form.handleSubmit(accept)} noValidate>
                            <FieldGroup>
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
                                                {name === "password" && (
                                                    <FieldDescription>{t("passwordHint", { min: PASSWORD_MIN_LENGTH })}</FieldDescription>
                                                )}
                                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                            </Field>
                                        )}
                                    />
                                ))}
                                <Button type="submit" disabled={form.formState.isSubmitting}>
                                    {form.formState.isSubmitting ? t("accepting") : t("accept")}
                                </Button>
                            </FieldGroup>
                        </form>
                    )}
                    <Button type="button" variant="outline" onClick={() => setConfirmDecline(true)}>
                        {t("decline")}
                    </Button>
                </FieldGroup>
            </CardContent>
            <ConfirmDialog
                open={confirmDecline}
                onOpenChange={setConfirmDecline}
                title={t("declineTitle", { church: invitation.churchName })}
                description={t("declineDescription")}
                confirmLabel={t("decline")}
                destructive
                onConfirm={decline}
            />
        </Card>
    );
}
