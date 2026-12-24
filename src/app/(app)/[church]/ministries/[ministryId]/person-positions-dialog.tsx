"use client";

import { useTranslations } from "next-intl";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand } from "@/components/on-demand";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { MinistryPersonPosition } from "@/features/ministries/schemas";
import { useFormDialog } from "@/hooks/use-form-dialog";

export const loadPersonPositionsForm = () => import("./person-positions-form");

/** The person as the page had them when the dialog opened, with the version that is sent back. */
export type EditedPerson = { id: string; name: string; allPositions: boolean; positions: MinistryPersonPosition[]; version: string };

export type PersonPositionsFormProps = {
    churchId: string;
    ministryId: string;
    person: EditedPerson;
    /** The Ministry's Positions to choose from */
    positions: MinistryPersonPosition[];
    onSaved: () => void;
};

type PersonPositionsDialogProps = Omit<PersonPositionsFormProps, "onSaved"> & {
    ministryName: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
};

/** Which Positions a person serves in, any or some: one dialog for the whole list, whose form arrives when wanted. */
export function PersonPositionsDialog({ ministryName, open, onOpenChange, person, ...form }: PersonPositionsDialogProps) {
    const t = useTranslations("Ministries");
    const { opening } = useFormDialog({ open, onOpenChange });
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{t("editPersonPositionsTitle", { name: person.name })}</DialogTitle>
                    <DialogDescription>
                        {t("editPersonPositionsDescription", { name: person.name, ministry: ministryName })}
                    </DialogDescription>
                </DialogHeader>
                <OnDemand key={opening} load={loadPersonPositionsForm} fallback={<FormSkeleton fields={2} />} takesFocus>
                    {({ PersonPositionsForm }) => <PersonPositionsForm {...form} person={person} onSaved={() => onOpenChange(false)} />}
                </OnDemand>
            </DialogContent>
        </Dialog>
    );
}
