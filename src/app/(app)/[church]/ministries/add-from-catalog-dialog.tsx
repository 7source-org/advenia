"use client";

import { LibraryBigIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { MinistryCatalogOption } from "./ministry-catalog-checklist";

const loadForm = () => import("./add-from-catalog-form");

export type AddFromCatalogProps = {
    churchId: string;
    /** The catalogue entries the Church can still add, named in its default language */
    available: MinistryCatalogOption[];
};

/** "Add from catalog": the default Ministries the Church doesn't have, to tick and add (none ticked at first). */
export function AddFromCatalogDialog(props: AddFromCatalogProps) {
    const t = useTranslations("Ministries");
    return (
        <FormDialog
            className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
            trigger={
                <Button variant="outline" {...preloadOnApproach(loadForm)}>
                    <LibraryBigIcon /> {t("addFromCatalog")}
                </Button>
            }>
            <DialogHeader>
                <DialogTitle>{t("addFromCatalogTitle")}</DialogTitle>
                <DialogDescription>{t("addFromCatalogDescription")}</DialogDescription>
            </DialogHeader>
            {props.available.length === 0 ? (
                <p className="text-muted-foreground">{t("catalogEmpty")}</p>
            ) : (
                <OnDemand load={loadForm} fallback={<FormSkeleton fields={3} />} takesFocus>
                    {({ AddFromCatalogForm }) => <AddFromCatalogForm {...props} />}
                </OnDemand>
            )}
        </FormDialog>
    );
}
