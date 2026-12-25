"use client";

import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const loadForm = () => import("./person-picker-form");

/** Each kind's texts (in `Ministries`): the dialog is the same. */
const TEXTS = {
    leader: { trigger: "nameLeader", title: "nameLeaderTitle", description: "nameLeaderDescription" },
    person: { trigger: "addPerson", title: "addPersonTitle", description: "addPersonDescription" },
} as const;

export type PersonPickerDialogProps = {
    /** What the picker picks for: a leader of the Ministry, or someone to serve in it */
    kind: "leader" | "person";
    churchId: string;
    ministryId: string;
    ministryName: string;
};

/** "Name leader" and "Add person": the design system's PersonPicker, whose form arrives when wanted. */
export function PersonPickerDialog(props: PersonPickerDialogProps) {
    const t = useTranslations("Ministries");
    const text = TEXTS[props.kind];
    return (
        <FormDialog
            className="sm:max-w-md"
            trigger={
                <Button variant={props.kind === "leader" ? "default" : "outline"} {...preloadOnApproach(loadForm)}>
                    <UserPlusIcon /> {t(text.trigger)}
                </Button>
            }>
            <DialogHeader>
                <DialogTitle>{t(text.title, { ministry: props.ministryName })}</DialogTitle>
                <DialogDescription>{t(text.description)}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadForm} fallback={<FormSkeleton fields={1} />} takesFocus>
                {({ PersonPickerForm }) => <PersonPickerForm {...props} />}
            </OnDemand>
        </FormDialog>
    );
}
