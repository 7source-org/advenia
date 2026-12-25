"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CreatePositionInput } from "@/features/positions/schemas";

const loadForm = () => import("./position-form");

export type PositionDialogProps = {
    churchId: string;
    ministryId: string;
    /** The Position to edit; without one, it creates */
    current?: CreatePositionInput & { id: string; version: string };
};

/** "New Position" and each row's "Edit Position", whose form arrives when wanted. */
export function PositionDialog(props: PositionDialogProps) {
    const t = useTranslations("Positions");
    const { current } = props;
    return (
        <FormDialog
            trigger={
                <Button
                    size={current ? "sm" : "default"}
                    variant={current ? "outline" : "default"}
                    aria-label={current && t("editNamed", { name: current.name })}
                    {...preloadOnApproach(loadForm)}>
                    {t(current ? "edit" : "new")}
                </Button>
            }>
            <Position {...props} />
        </FormDialog>
    );
}

/** The Position as the page had it when the dialog opened, also while its form arrives. */
function Position({ current: opened, ...props }: PositionDialogProps) {
    const t = useTranslations("Positions");
    const [current] = useState(opened);
    return (
        <>
            <DialogHeader>
                <DialogTitle className="break-words">{current ? t("editNamed", { name: current.name }) : t("new")}</DialogTitle>
                <DialogDescription>{t("formDescription")}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadForm} fallback={<FormSkeleton fields={2} />} takesFocus>
                {({ PositionForm }) => <PositionForm {...props} current={current} />}
            </OnDemand>
        </>
    );
}
