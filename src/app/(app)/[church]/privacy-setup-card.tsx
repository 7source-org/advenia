"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog, useDialogForm } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { type SetupStep, SetupSteps } from "@/components/setup-steps";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogClose, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DataProtectionContact } from "@/features/privacy/schemas";

const loadContactForm = () => import("./data-protection-contact-form");

type PrivacySetupCardProps = {
    church: { id: string; name: string; country: string; version: string };
    contact: DataProtectionContact | null;
    /** The Privacy notice's screen (its draft) */
    noticeHref: string;
    /** The administrator's own name and e-mail: the contact's form starts with them (not saved until submitted) */
    administrator: { name: string; email: string };
};

/**
 * "Set up your church's privacy", embedded inside the Church attention Action Queue for Church administrators until
 * Privacy notice version 1 is published: (1) the Data protection contact; (2) the Privacy notice.
 */
export function PrivacySetupCard({ church, contact, noticeHref, administrator }: PrivacySetupCardProps) {
    const t = useTranslations("Privacy");
    const [open, setOpen] = useState(false);
    // The contact step's state; the notice is always what comes after it (the card goes once it is published)
    const contactStep = contact
        ? { status: "done" as const, label: t("stepDone"), variant: "outline" as const, action: t("contactStepChange") }
        : { status: "next" as const, label: t("stepNext"), variant: "default" as const, action: t("contactStepAction") };

    const steps: SetupStep[] = [
        {
            id: "contact",
            title: t("contactStepTitle"),
            why: t("contactStepWhy"),
            status: contactStep.status,
            statusLabel: contactStep.label,
            action: (
                <Button variant={contactStep.variant} size="sm" {...preloadOnApproach(loadContactForm)} onClick={() => setOpen(true)}>
                    {contactStep.action}
                </Button>
            ),
        },
        {
            id: "notice",
            title: t("noticeStepTitle"),
            why: t("noticeStepWhy"),
            status: "next",
            statusLabel: t("stepNext"),
            action: (
                <Link
                    href={noticeHref}
                    prefetch={false}
                    className={buttonVariants({ variant: contact ? "default" : "outline", size: "sm" })}>
                    {t("noticeStepAction")}
                </Link>
            ),
        },
    ];

    return (
        <Card className="max-w-none border-0 bg-transparent shadow-none">
            <CardHeader>
                <CardTitle>{t("setupTitle")}</CardTitle>
                <CardDescription>{t("setupDescription", { name: church.name })}</CardDescription>
            </CardHeader>
            <CardContent>
                <SetupSteps steps={steps} whyLabel={t("why")} />
            </CardContent>
            <FormDialog open={open} onOpenChange={setOpen} className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("contactTitle")}</DialogTitle>
                    <DialogDescription>{contact ? t("contactDescription") : t("contactPrefilled")}</DialogDescription>
                </DialogHeader>
                <OnDemand load={loadContactForm} fallback={<FormSkeleton fields={3} />} takesFocus>
                    {({ DataProtectionContactForm }) => (
                        <DataProtectionContactForm
                            churchId={church.id}
                            country={church.country}
                            version={church.version}
                            initial={contact ?? { ...administrator, phone: null }}
                            prefilled={!contact}
                            idPrefix="setup-contact"
                            onSaved={() => setOpen(false)}
                            secondaryAction={(state) => <CancelContact {...state} />}
                        />
                    )}
                </OnDemand>
            </FormDialog>
        </Card>
    );
}

/** Cancel, and the form's state for its dialog: the same form is also on a page. */
function CancelContact(state: { dirty: boolean; saving: boolean }) {
    const t = useTranslations("Common");
    useDialogForm(state);
    return (
        <DialogClose disabled={state.saving} render={<Button type="button" variant="outline" />}>
            {t("cancel")}
        </DialogClose>
    );
}
