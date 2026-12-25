"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { MinistryColor } from "@/features/ministries/schemas";

const loadForm = () => import("./create-ministry-form");

export type CreateMinistryFormProps = {
    churchId: string;
    /** The colour the service would give it (the first one the Church doesn't use yet) */
    suggestedColor: MinistryColor;
};

/** "New Ministry": a name, an optional description, an icon from the curated set and a colour from the palette. */
export function CreateMinistryDialog({ label, ...form }: CreateMinistryFormProps & { label: string }) {
    const t = useTranslations("Ministries");
    return (
        <FormDialog
            className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
            trigger={
                <Button {...preloadOnApproach(loadForm)}>
                    <PlusIcon /> {label}
                </Button>
            }>
            <DialogHeader>
                <DialogTitle>{t("new")}</DialogTitle>
                <DialogDescription>{t("newDescription")}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadForm} fallback={<FormSkeleton fields={4} />} takesFocus>
                {({ CreateMinistryForm }) => <CreateMinistryForm {...form} />}
            </OnDemand>
        </FormDialog>
    );
}
