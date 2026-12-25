"use client";

import { useTranslations } from "next-intl";
import { PendingButton } from "@/components/pending-button";
import { type Accepting, useAcceptInvitation } from "./use-accept-invitation";

/** The invitee's own login is signed in here: accepting takes one button. */
export function AcceptAsInvitee({ email, ...accepting }: Accepting & { email: string }) {
    const t = useTranslations("Invitation");
    const { accept, pending } = useAcceptInvitation(accepting);
    return (
        <>
            <p className="text-sm break-words text-muted-foreground">{t("acceptAs", { email })}</p>
            <PendingButton type="button" pending={pending} pendingLabel={t("accepting")} onClick={() => accept()}>
                {t("acceptWithLogin")}
            </PendingButton>
        </>
    );
}
