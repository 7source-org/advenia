"use client";

import { CheckIcon, CopyIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

const loadForm = () => import("./create-webhook-form");

export function CreateWebhookDialog(props: { churchId: string }) {
    const t = useTranslations("Webhooks");
    return (
        <FormDialog
            className="max-h-[90dvh] overflow-y-auto"
            trigger={
                <Button {...preloadOnApproach(loadForm)}>
                    <PlusIcon /> {t("new")}
                </Button>
            }>
            <NewWebhook {...props} />
        </FormDialog>
    );
}

/** The form, then the secret it created: gone for good once the dialog closes. */
function NewWebhook({ churchId }: { churchId: string }) {
    const t = useTranslations("Webhooks");
    const [created, setCreated] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    if (!created) {
        return (
            <>
                <DialogHeader>
                    <DialogTitle>{t("new")}</DialogTitle>
                    <DialogDescription>{t("newDescription")}</DialogDescription>
                </DialogHeader>
                <OnDemand load={loadForm} fallback={<FormSkeleton fields={4} />} takesFocus>
                    {({ CreateWebhookForm }) => <CreateWebhookForm churchId={churchId} onCreated={setCreated} />}
                </OnDemand>
            </>
        );
    }

    async function copy(text: string) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
    }

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("createdTitle")}</DialogTitle>
                <DialogDescription>{t("createdDescription")}</DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
                <Input readOnly value={created} aria-label={t("secret")} className="font-mono" />
                <Button variant="outline" size="icon" onClick={() => copy(created)} aria-label={copied ? t("copied") : t("copy")}>
                    {copied ? <CheckIcon /> : <CopyIcon />}
                </Button>
            </div>
            <DialogFooter>
                <DialogClose render={<Button />}>{t("done")}</DialogClose>
            </DialogFooter>
        </>
    );
}
