"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { EmailChangeTakenDetails } from "@/features/persons/schemas";
import { requestEmailChangeAction } from "./actions";

/**
 * The e-mail, read-only, and its change: the answer is neutral ("if the address can be used, we sent a link"), except
 * for an address another Person of one of the person's Churches uses, refused naming the Church. `error` is the code a
 * change link landed back with (`?error=`), e.g. the address taken by the time it was verified.
 */
export function EmailChangeDialog({ email, error }: { email: string; error: string | null }) {
    const t = useTranslations("Settings");
    const [open, setOpen] = useState(false);
    const [newEmail, setNewEmail] = useState("");
    const [failure, setFailure] = useState<string>();
    const [sent, setSent] = useState(false);
    const [pending, startTransition] = useTransition();

    function openChange(next: boolean) {
        if (pending) return;
        setOpen(next);
        setNewEmail("");
        setFailure(undefined);
        setSent(false);
    }

    function submit(event: React.FormEvent) {
        event.preventDefault();
        setFailure(undefined);
        startTransition(async () => {
            const result = await requestEmailChangeAction({ email: newEmail });
            if (result.ok) return setSent(true);
            if (result.code === "EMAIL_TAKEN") {
                return setFailure(t("emailTakenInChurch", { church: (result.details as EmailChangeTakenDetails).church }));
            }
            setFailure(result.fieldErrors?.email?.[0] ?? result.error);
        });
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
                            <form onSubmit={submit} noValidate className="grid gap-4">
                                <DialogHeader>
                                    <DialogTitle>{t("changeEmailTitle")}</DialogTitle>
                                    <DialogDescription>{t("changeEmailDescription", { email })}</DialogDescription>
                                </DialogHeader>
                                <Field data-invalid={Boolean(failure)}>
                                    <FieldLabel htmlFor="new-email">{t("newEmail")}</FieldLabel>
                                    <Input
                                        id="new-email"
                                        type="email"
                                        autoComplete="email"
                                        value={newEmail}
                                        onChange={(event) => setNewEmail(event.target.value)}
                                        aria-invalid={Boolean(failure)}
                                    />
                                    {failure && <FieldError>{failure}</FieldError>}
                                </Field>
                                <DialogFooter>
                                    <Button type="submit" disabled={pending || !newEmail.trim()}>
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
