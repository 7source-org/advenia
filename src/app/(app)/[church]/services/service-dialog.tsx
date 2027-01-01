"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { RowVerb } from "@/components/row-verb";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CreateServiceInput, SelectableServiceMinistry, ServicePlanMinistry } from "@/features/services/schemas";

// Only the buttons and the dialogs' titles come with the page, which may list many Services. The forms, with the schemas and
// the plan, arrive when someone approaches a button.
const loadCreateForm = () => import("./create-service-form");
const loadEditForm = () => import("./edit-service-form");

const dialogClass = "sm:max-w-lg";

export type CreateServiceFormProps = {
    churchId: string;
    /** The Services page and the month it shows: a Service saved in another month opens there */
    href: string;
    month: string;
    timeZone: string;
    availableMinistries: readonly SelectableServiceMinistry[];
};

export type EditServiceFormProps = CreateServiceFormProps & {
    service: Omit<CreateServiceInput, "ministries"> & {
        id: string;
        version: string;
        seriesId: string | null;
        ministries: readonly ServicePlanMinistry[];
        seriesOverrides?: Readonly<Record<string, number>>;
    };
};

export function CreateServiceDialog(props: CreateServiceFormProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            className={dialogClass}
            trigger={
                <Button {...preloadOnApproach(loadCreateForm)}>
                    <PlusIcon />
                    {t("new")}
                </Button>
            }>
            <DialogHeader>
                <DialogTitle>{t("new")}</DialogTitle>
                <DialogDescription>{t("createDescription", { timeZone: props.timeZone })}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadCreateForm} fallback={<FormSkeleton fields={5} />} takesFocus>
                {({ CreateServiceForm }) => <CreateServiceForm {...props} />}
            </OnDemand>
        </FormDialog>
    );
}

export function EditServiceDialog(props: EditServiceFormProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            className={dialogClass}
            trigger={
                <Button variant="outline" size="sm" {...preloadOnApproach(loadEditForm)}>
                    <RowVerb of={props.service.name}>{t("edit")}</RowVerb>
                </Button>
            }>
            <EditService {...props} />
        </FormDialog>
    );
}

/** The Service as the page had it when the dialog opened, whatever a refresh brings. */
function EditService({ service: current, ...props }: EditServiceFormProps) {
    const t = useTranslations("Services");
    const [service] = useState(current);
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("editTitle", { name: service.name })}</DialogTitle>
                <DialogDescription>
                    {t(service.seriesId ? "editOccurrenceDescription" : "createDescription", { timeZone: props.timeZone })}
                </DialogDescription>
            </DialogHeader>
            <OnDemand load={loadEditForm} fallback={<FormSkeleton fields={5} />} takesFocus>
                {({ EditServiceForm }) => <EditServiceForm {...props} service={service} />}
            </OnDemand>
        </>
    );
}
