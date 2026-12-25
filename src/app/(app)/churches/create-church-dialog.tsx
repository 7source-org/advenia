"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { MinistryCatalogOption } from "@/app/(app)/[church]/ministries/ministry-catalog-checklist";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Locale } from "@/i18n/config";

const loadCreateForm = () => import("./create-church-form");
const loadImportForm = () => import("./import-church-form");
/** Both, since each tab is there from the start */
const loadForms = () => Promise.all([loadCreateForm(), loadImportForm()]);

export type CreateChurchFormProps = {
    /** The browser's time zone (preselected when it belongs to the chosen country) */
    detectedTimeZone: string | null;
    /** Base URL shown in the slug hint */
    appUrl: string;
    /** The default Ministries, named in each language (the checklist follows the chosen default language) */
    ministryCatalog: Record<Locale, MinistryCatalogOption[]>;
};

type CreateChurchDialogProps = CreateChurchFormProps & {
    label: string;
    /** Largest export accepted, in MB */
    importMaxSizeMb: number;
};

/** A new Church, from scratch or brought from another Instance by its export. */
export function CreateChurchDialog({ label, ...props }: CreateChurchDialogProps) {
    return (
        <FormDialog
            className="max-h-[90dvh] overflow-y-auto"
            trigger={
                <Button {...preloadOnApproach(loadForms)}>
                    <PlusIcon /> {label}
                </Button>
            }>
            <NewChurch {...props} />
        </FormDialog>
    );
}

/** The two forms, each in a tab that keeps what was given to it. */
function NewChurch({ importMaxSizeMb, ...form }: Omit<CreateChurchDialogProps, "label">) {
    const t = useTranslations("Churches");
    const [origin, setOrigin] = useState<"scratch" | "import">("scratch");
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("create")}</DialogTitle>
                <DialogDescription>{origin === "import" ? t("import.description") : t("createDescription")}</DialogDescription>
            </DialogHeader>
            <Tabs value={origin} onValueChange={setOrigin}>
                <TabsList aria-label={t("origin")}>
                    <TabsTrigger value="scratch">{t("fromScratch")}</TabsTrigger>
                    <TabsTrigger value="import">{t("fromExport")}</TabsTrigger>
                </TabsList>
                <TabsContent value="scratch" keepMounted className="pt-4">
                    <OnDemand load={loadCreateForm} fallback={<FormSkeleton fields={5} />}>
                        {({ CreateChurchForm }) => <CreateChurchForm {...form} />}
                    </OnDemand>
                </TabsContent>
                <TabsContent value="import" keepMounted className="pt-4">
                    <OnDemand load={loadImportForm} fallback={<FormSkeleton fields={2} />}>
                        {({ ImportChurchForm }) => <ImportChurchForm maxSizeMb={importMaxSizeMb} appUrl={form.appUrl} />}
                    </OnDemand>
                </TabsContent>
            </Tabs>
        </>
    );
}
