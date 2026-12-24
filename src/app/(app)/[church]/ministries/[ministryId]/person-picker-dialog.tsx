"use client";

import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useFormDialog } from "@/hooks/use-form-dialog";

const loadForm = () => import("./person-picker-form");

/** Each kind's texts (in `Ministries`): the dialog is the same. */
const TEXTS = {
    leader: { trigger: "nameLeader", title: "nameLeaderTitle", description: "nameLeaderDescription" },
    person: { trigger: "addPerson", title: "addPersonTitle", description: "addPersonDescription" },
} as const;

type PersonPickerDialogProps = {
    /** What the picker picks for: a leader of the Ministry, or someone to serve in it */
    kind: "leader" | "person";
    churchId: string;
    ministryId: string;
    ministryName: string;
};

export type PersonPickerFormProps = PersonPickerDialogProps & { onPicked: () => void };

/** "Name leader" and "Add person": the design system's PersonPicker, whose form arrives when wanted. */
export function PersonPickerDialog(props: PersonPickerDialogProps) {
    const t = useTranslations("Ministries");
    const { open, opening, onOpenChange } = useFormDialog();
    const text = TEXTS[props.kind];
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogTrigger render={<Button variant={props.kind === "leader" ? "default" : "outline"} {...preloadOnApproach(loadForm)} />}>
                <UserPlusIcon /> {t(text.trigger)}
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>{t(text.title, { ministry: props.ministryName })}</DialogTitle>
                    <DialogDescription>{t(text.description)}</DialogDescription>
                </DialogHeader>
                <OnDemand key={opening} load={loadForm} fallback={<FormSkeleton fields={1} />} takesFocus>
                    {({ PersonPickerForm }) => <PersonPickerForm {...props} onPicked={() => onOpenChange(false)} />}
                </OnDemand>
            </DialogContent>
        </Dialog>
    );
}
