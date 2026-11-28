"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { InvitationDetails } from "@/features/persons/schemas";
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

/** The Invitation: who invites to which Church, then a password and Accept (no login for the e-mail yet) or Decline. */
export function InvitationCard({ token, invitation }: { token: string; invitation: InvitationDetails }) {
    const t = useTranslations("Invitation");
    const tValidation = useTranslations("Validation");
    const format = useFormatter();
    const router = useRouter();
    const [declined, setDeclined] = useState(false);
    const [confirmDecline, setConfirmDecline] = useState(false);
    const schema = useMemo(() => newPasswordSchema(tValidation), [tValidation]);
    const form = useForm<NewPasswordInput>({ resolver: zodResolver(schema), defaultValues: { password: "", confirmPassword: "" } });

    async function accept({ password }: NewPasswordInput) {
        const result = await acceptInvitationAction(token, { password });
        if (!result.ok) {
            toast.error(result.error);
            return;
        }
        toast.success(t("accepted", { church: invitation.churchName }));
        router.replace(`/${result.data.slug}`);
        router.refresh();
    }

    async function decline() {
        const result = await declineInvitationAction(token);
        if (!result.ok) {
            toast.error(result.error);
            return;
        }
        setConfirmDecline(false);
        setDeclined(true);
    }

    if (declined) return <InvitationGone reason="declined" />;

    const expires = format.dateTime(invitation.expiresAt, { dateStyle: "long", timeStyle: "short" });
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
                    {invitation.hasLogin ? (
                        <p className="text-sm text-muted-foreground">{t("hasLogin", { email: invitation.email })}</p>
                    ) : (
                        <form onSubmit={form.handleSubmit(accept)} noValidate>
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
