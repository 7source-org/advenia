"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand } from "@/components/on-demand";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { MinistryPersonPosition } from "@/features/ministries/schemas";

export const loadPersonPositionsForm = () => import("./person-positions-form");

/** The person as the page had them when the dialog opened, with the version that is sent back. */
export type EditedPerson = { id: string; name: string; allPositions: boolean; positions: MinistryPersonPosition[]; version: string };

export type PersonPositionsFormProps = {
    churchId: string;
    ministryId: string;
    person: EditedPerson;
    /** The Ministry's Positions to choose from */
    positions: MinistryPersonPosition[];
};

type PersonPositionsDialogProps = PersonPositionsFormProps & {
    ministryName: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
};

/** Which Positions a person serves in, any or some: one dialog for the whole list, whose form arrives when wanted. */
export function PersonPositionsDialog({ open, onOpenChange, ...props }: PersonPositionsDialogProps) {
    return (
        <FormDialog open={open} onOpenChange={onOpenChange} className="max-h-[90dvh] overflow-y-auto">
            <PersonPositions {...props} />
        </FormDialog>
    );
}

/** The person as the page had them when the dialog opened, also while the form arrives. */
function PersonPositions({ ministryName, person: opened, ...form }: PersonPositionsFormProps & { ministryName: string }) {
    const t = useTranslations("Ministries");
    const [person] = useState(opened);
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("editPersonPositionsTitle", { name: person.name })}</DialogTitle>
                <DialogDescription>{t("editPersonPositionsDescription", { name: person.name, ministry: ministryName })}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadPersonPositionsForm} fallback={<FormSkeleton fields={2} />} takesFocus>
                {({ PersonPositionsForm }) => <PersonPositionsForm {...form} person={person} />}
            </OnDemand>
        </>
    );
}
