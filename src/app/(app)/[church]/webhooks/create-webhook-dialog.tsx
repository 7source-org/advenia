"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { OneTimeSecret } from "@/components/one-time-secret";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const loadForm = () => import("./create-webhook-form");

export function CreateWebhookDialog(props: { churchId: string }) {
    const t = useTranslations("Webhooks");
    return (
        <FormDialog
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

    return (
        <OneTimeSecret
            title={t("createdTitle")}
            description={t("createdDescription")}
            label={t("secret")}
            value={created}
            doneLabel={t("done")}
        />
    );
}
