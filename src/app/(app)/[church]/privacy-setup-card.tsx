"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { type SetupStep, SetupSteps } from "@/components/setup-steps";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DataProtectionContact } from "@/features/privacy/schemas";
import { DataProtectionContactForm } from "./settings/data-protection-contact-form";

type PrivacySetupCardProps = {
    church: { id: string; name: string; country: string; version: string };
    contact: DataProtectionContact | null;
    /** The administrator's own name and e-mail: the contact's form starts with them (not saved until submitted) */
    administrator: { name: string; email: string };
};

/**
 * "Set up your church's privacy", on the Church's Home for its administrators until the Privacy notice's version 1:
 * (1) the Data protection contact, done once saved; (2) the Privacy notice. It blocks nothing meanwhile.
 */
export function PrivacySetupCard({ church, contact, administrator }: PrivacySetupCardProps) {
    const t = useTranslations("Privacy");
    const [open, setOpen] = useState(false);
    const contactDone = contact !== null;

    const steps: SetupStep[] = [
        {
            id: "contact",
            title: t("contactStepTitle"),
            why: t("contactStepWhy"),
            status: contactDone ? "done" : "next",
            statusLabel: contactDone ? t("stepDone") : t("stepNext"),
            action: (
                <Button variant={contactDone ? "outline" : "default"} size="sm" onClick={() => setOpen(true)}>
                    {contactDone ? t("contactStepChange") : t("contactStepAction")}
                </Button>
            ),
        },
        {
            id: "notice",
            title: t("noticeStepTitle"),
            why: t("noticeStepWhy"),
            status: contactDone ? "next" : "later",
            statusLabel: contactDone ? t("stepNext") : undefined,
        },
    ];

    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle>{t("setupTitle")}</CardTitle>
                <CardDescription>{t("setupDescription", { name: church.name })}</CardDescription>
            </CardHeader>
            <CardContent>
                <SetupSteps steps={steps} whyLabel={t("why")} />
            </CardContent>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{t("contactTitle")}</DialogTitle>
                        <DialogDescription>{contactDone ? t("contactDescription") : t("contactPrefilled")}</DialogDescription>
                    </DialogHeader>
                    <DataProtectionContactForm
                        churchId={church.id}
                        country={church.country}
                        version={church.version}
                        initial={contact ?? { ...administrator, phone: null }}
                        idPrefix="setup-contact"
                        onSaved={() => setOpen(false)}
                        secondaryAction={
                            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                                {t("cancel")}
                            </Button>
                        }
                    />
                </DialogContent>
            </Dialog>
        </Card>
    );
}
