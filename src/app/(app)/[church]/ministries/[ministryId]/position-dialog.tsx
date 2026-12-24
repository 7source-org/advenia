"use client";

import { useTranslations } from "next-intl";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { CreatePositionInput } from "@/features/positions/schemas";
import { useFormDialog } from "@/hooks/use-form-dialog";

const loadForm = () => import("./position-form");

type PositionDialogProps = {
    churchId: string;
    ministryId: string;
    /** The Position to edit; without one, it creates */
    current?: CreatePositionInput & { id: string; version: string };
};

export type PositionFormProps = PositionDialogProps & { onSaved: () => void };

/** "New Position" and each row's "Edit Position", whose form arrives when wanted. */
export function PositionDialog(props: PositionDialogProps) {
    const t = useTranslations("Positions");
    const { open, opening, onOpenChange } = useFormDialog();
    const { current } = props;
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogTrigger
                render={
                    <Button
                        size={current ? "sm" : "default"}
                        variant={current ? "outline" : "default"}
                        aria-label={current && t("editNamed", { name: current.name })}
                        {...preloadOnApproach(loadForm)}
                    />
                }>
                {t(current ? "edit" : "new")}
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle className="break-words">{current ? t("editNamed", { name: current.name }) : t("new")}</DialogTitle>
                    <DialogDescription>{t("formDescription")}</DialogDescription>
                </DialogHeader>
                <OnDemand key={opening} load={loadForm} fallback={<FormSkeleton fields={2} />} takesFocus>
                    {({ PositionForm }) => <PositionForm {...props} onSaved={() => onOpenChange(false)} />}
                </OnDemand>
            </DialogContent>
        </Dialog>
    );
}
