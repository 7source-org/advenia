"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { RowVerb } from "@/components/row-verb";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// The forms arrive when someone approaches a button, as in `service-dialog.tsx`
const loadPauseForm = () => import("./pause-service-series-form");
const loadResumeForm = () => import("./resume-service-series-form");

export type PauseServiceSeriesFormProps = {
    churchId: string;
    today: string;
    series: { id: string; name: string; effectiveStartDate: string; version: string };
};

export type ResumeServiceSeriesFormProps = {
    churchId: string;
    today: string;
    series: { id: string; name: string; pausedFrom: string; resumesOn: string | null; version: string };
};

export function PauseServiceSeriesDialog(props: PauseServiceSeriesFormProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            trigger={
                <Button variant="outline" size="sm" {...preloadOnApproach(loadPauseForm)}>
                    <RowVerb of={props.series.name}>{t("pauseSeries")}</RowVerb>
                </Button>
            }>
            <PauseServiceSeries {...props} />
        </FormDialog>
    );
}

/** The series as the page had it when the dialog opened, whatever a refresh brings. */
function PauseServiceSeries({ series: current, ...props }: PauseServiceSeriesFormProps) {
    const t = useTranslations("Services");
    const [series] = useState(current);
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("pauseSeriesTitle", { name: series.name })}</DialogTitle>
                <DialogDescription>{t("pauseSeriesDescription")}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadPauseForm} fallback={<FormSkeleton fields={2} />} takesFocus>
                {({ PauseServiceSeriesForm }) => <PauseServiceSeriesForm {...props} series={series} />}
            </OnDemand>
        </>
    );
}

export function ResumeServiceSeriesDialog(props: ResumeServiceSeriesFormProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            trigger={
                <Button variant="outline" size="sm" {...preloadOnApproach(loadResumeForm)}>
                    <RowVerb of={props.series.name}>{t("resumeSeries")}</RowVerb>
                </Button>
            }>
            <ResumeServiceSeries {...props} />
        </FormDialog>
    );
}

/** As above: the series of the opening. */
function ResumeServiceSeries({ series: current, ...props }: ResumeServiceSeriesFormProps) {
    const t = useTranslations("Services");
    const [series] = useState(current);
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("resumeSeriesTitle", { name: series.name })}</DialogTitle>
                <DialogDescription>{t("resumeSeriesDescription")}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadResumeForm} fallback={<FormSkeleton fields={1} />} takesFocus>
                {({ ResumeServiceSeriesForm }) => <ResumeServiceSeriesForm {...props} series={series} />}
            </OnDemand>
        </>
    );
}
