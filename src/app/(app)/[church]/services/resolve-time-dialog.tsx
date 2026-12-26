"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { RowVerb } from "@/components/row-verb";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Service } from "@/features/services/schemas";

// The form arrives when someone approaches the button, as in `service-dialog.tsx`
const loadForm = () => import("./resolve-time-form");

export type ResolveTimeFormProps = {
    churchId: string;
    service: Pick<Service, "id" | "name" | "timeZone" | "pendingTimes"> & { version: string };
};

export function ResolveTimeDialog(props: ResolveTimeFormProps) {
    const t = useTranslations("Services");
    return (
        <FormDialog
            trigger={
                <Button size="sm" variant="outline" {...preloadOnApproach(loadForm)}>
                    <RowVerb of={props.service.name}>{t("resolveTime")}</RowVerb>
                </Button>
            }>
            <ResolveTime {...props} />
        </FormDialog>
    );
}

/** The Service as the page had it when the dialog opened, whatever a refresh brings. */
function ResolveTime({ churchId, service: current }: ResolveTimeFormProps) {
    const t = useTranslations("Services");
    const [service] = useState(current);
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("resolveTitle", { name: service.name })}</DialogTitle>
                <DialogDescription>{t("resolveDescription", { timeZone: service.timeZone })}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadForm} fallback={<FormSkeleton fields={1} />} takesFocus>
                {({ ResolveTimeForm }) => <ResolveTimeForm churchId={churchId} service={service} />}
            </OnDemand>
        </>
    );
}
