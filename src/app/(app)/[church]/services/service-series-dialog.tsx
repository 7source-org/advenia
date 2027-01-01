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
import type { SelectableServiceMinistry, ServiceSeries, ServiceSeriesSuggestion } from "@/features/services/schemas";
import type { WeekdayOption } from "./service-fields";

// The forms arrive when someone approaches a button, as in `service-dialog.tsx`
const loadCreateForm = () => import("./create-service-series-form");
const loadEditForm = () => import("./edit-service-series-form");

const dialogClass = "sm:max-w-lg";

type SeriesFormProps = {
    churchId: string;
    timeZone: string;
    today: string;
    weekdays: WeekdayOption[];
    availableMinistries: readonly SelectableServiceMinistry[];
};

export type CreateServiceSeriesFormProps = SeriesFormProps & { suggestions: ServiceSeriesSuggestion[] };

export type EditServiceSeriesFormProps = SeriesFormProps & {
    series: Pick<ServiceSeries, "id" | "name" | "effectiveStartDate" | "patterns"> & { version: string };
};

export function CreateServiceSeriesDialog(props: CreateServiceSeriesFormProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            className={dialogClass}
            trigger={
                <Button variant="outline" {...preloadOnApproach(loadCreateForm)}>
                    <PlusIcon />
                    {t("newSeries")}
                </Button>
            }>
            <DialogHeader>
                <DialogTitle>{t("newSeries")}</DialogTitle>
                <DialogDescription>{t("createDescription", { timeZone: props.timeZone })}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadCreateForm} fallback={<FormSkeleton fields={6} />} takesFocus>
                {({ CreateServiceSeriesForm }) => <CreateServiceSeriesForm {...props} />}
            </OnDemand>
        </FormDialog>
    );
}

export function EditServiceSeriesDialog(props: EditServiceSeriesFormProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            className={dialogClass}
            trigger={
                <Button variant="outline" size="sm" {...preloadOnApproach(loadEditForm)}>
                    <RowVerb of={props.series.name}>{t("edit")}</RowVerb>
                </Button>
            }>
            <EditServiceSeries {...props} />
        </FormDialog>
    );
}

/** The series as the page had it when the dialog opened, whatever a refresh brings. */
function EditServiceSeries({ series: current, ...props }: EditServiceSeriesFormProps) {
    const t = useTranslations("Services");
    const [series] = useState(current);
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("editSeriesTitle", { name: series.name })}</DialogTitle>
                <DialogDescription>{t("editSeriesDescription", { timeZone: props.timeZone })}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadEditForm} fallback={<FormSkeleton fields={6} />} takesFocus>
                {({ EditServiceSeriesForm }) => <EditServiceSeriesForm {...props} series={series} />}
            </OnDemand>
        </>
    );
}
