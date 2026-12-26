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

const loadForm = () => import("./create-api-key-form");

export function CreateApiKeyDialog() {
    const t = useTranslations("ApiKeys");
    return (
        <FormDialog
            trigger={
                <Button {...preloadOnApproach(loadForm)}>
                    <PlusIcon /> {t("new")}
                </Button>
            }>
            <NewApiKey />
        </FormDialog>
    );
}

/** The form, then the key it created: gone for good once the dialog closes. */
function NewApiKey() {
    const t = useTranslations("ApiKeys");
    const [created, setCreated] = useState<string | null>(null);

    if (!created) {
        return (
            <>
                <DialogHeader>
                    <DialogTitle>{t("new")}</DialogTitle>
                    <DialogDescription>{t("description")}</DialogDescription>
                </DialogHeader>
                <OnDemand load={loadForm} fallback={<FormSkeleton fields={3} />} takesFocus>
                    {({ CreateApiKeyForm }) => <CreateApiKeyForm onCreated={setCreated} />}
                </OnDemand>
            </>
        );
    }

    return (
        <OneTimeSecret
            title={t("createdTitle")}
            description={t("createdDescription")}
            label={t("columnKey")}
            value={created}
            doneLabel={t("done")}
        />
    );
}
