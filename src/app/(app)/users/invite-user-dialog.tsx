"use client";

import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { FormDialog } from "@/components/form-dialog";
import { FormSkeleton } from "@/components/form-skeleton";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const loadForm = () => import("./invite-user-form");

export function InviteUserDialog() {
    const t = useTranslations("Users");
    return (
        <FormDialog
            trigger={
                <Button {...preloadOnApproach(loadForm)}>
                    <UserPlusIcon /> {t("invite")}
                </Button>
            }>
            <DialogHeader>
                <DialogTitle>{t("invite")}</DialogTitle>
                <DialogDescription>{t("inviteDescription")}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadForm} fallback={<FormSkeleton fields={3} />} takesFocus>
                {({ InviteUserForm }) => <InviteUserForm />}
            </OnDemand>
        </FormDialog>
    );
}
