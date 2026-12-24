"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ActionFailure } from "@/components/action-failure";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type EmailChangeInput, type EmailChangeTakenDetails, emailChangeSchema } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { requestEmailChangeAction } from "./actions";

/**
 * The e-mail, read-only, and its change: the answer is neutral ("if the address can be used, we sent a link"), except
 * for an address another Person of one of the person's Churches uses, refused naming the Church. `error` is the code a
 * change link landed back with (`?error=`), e.g. the address taken by the time it was verified.
 */
export function EmailChangeDialog({ email, error }: { email: string; error: string | null }) {
    const t = useTranslations("Settings");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => emailChangeSchema(tValidation), [tValidation]);
    const form = useForm<EmailChangeInput>({ resolver: zodResolver(schema), defaultValues: { email: "" } });
    const [open, setOpen] = useState(false);
    const [sent, setSent] = useState(false);
    const pending = form.formState.isSubmitting;

    function openChange(next: boolean) {
        if (pending) return;
        setOpen(next);
        form.reset({ email: "" });
        setSent(false);
    }

    async function submit(values: EmailChangeInput) {
        const result = await call(requestEmailChangeAction, values);
        if (result.ok) return setSent(true);
        const refusal =
            result.code === "EMAIL_TAKEN"
                ? { ...result, error: t("emailTakenInChurch", { church: (result.details as EmailChangeTakenDetails).church }) }
                : result;
        applyRefusal(form, refusal, { EMAIL_TAKEN: "email", EMAIL_UNCHANGED: "email", EMAIL_INVALID: "email" });
    }

    return (
        <div className="grid gap-2">
            <div className="flex flex-wrap items-end gap-2">
                <Field className="min-w-0 flex-1">
                    <FieldLabel htmlFor="profile-email">{t("profileEmail")}</FieldLabel>
                    <Input id="profile-email" value={email} readOnly />
                </Field>
                <Dialog open={open} onOpenChange={openChange}>
                    <DialogTrigger render={<Button type="button" variant="outline" />}>{t("changeEmail")}</DialogTrigger>
                    <DialogContent>
                        {sent ? (
                            <>
                                <DialogHeader>
                                    <DialogTitle>{t("emailChangeSentTitle")}</DialogTitle>
                                    <DialogDescription>{t("emailChangeSent", { email })}</DialogDescription>
                                </DialogHeader>
                                <DialogFooter>
                                    <Button type="button" onClick={() => openChange(false)}>
                                        {t("done")}
                                    </Button>
                                </DialogFooter>
                            </>
                        ) : (
                            <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
                                <DialogHeader>
                                    <DialogTitle>{t("changeEmailTitle")}</DialogTitle>
                                    <DialogDescription>{t("changeEmailDescription", { email })}</DialogDescription>
                                </DialogHeader>
                                <Controller
                                    name="email"
                                    control={form.control}
                                    render={({ field, fieldState }) => (
                                        <Field data-invalid={fieldState.invalid}>
                                            <FieldLabel htmlFor="new-email">{t("newEmail")}</FieldLabel>
                                            <Input
                                                {...field}
                                                id="new-email"
                                                type="email"
                                                autoComplete="email"
                                                aria-invalid={fieldState.invalid}
                                            />
                                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                        </Field>
                                    )}
                                />
                                <ActionFailure failure={failureOf(form)} />
                                <DialogFooter>
                                    <Button type="submit" disabled={pending}>
                                        {pending ? t("sending") : t("sendEmailChange")}
                                    </Button>
                                </DialogFooter>
                            </form>
                        )}
                    </DialogContent>
                </Dialog>
            </div>
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error === "EMAIL_TAKEN" ? t("emailChangeTakenLater") : t("emailChangeLinkInvalid")}
                </p>
            )}
        </div>
    );
}
