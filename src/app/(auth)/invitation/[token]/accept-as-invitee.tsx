"use client";

import { useTranslations } from "next-intl";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { NoticeChanged } from "./notice-changed";
import { type Accepting, useAcceptInvitation } from "./use-accept-invitation";

/** The invitee's own login is signed in here: accepting takes one button. */
export function AcceptAsInvitee({ email, ...accepting }: Accepting & { email: string }) {
    const t = useTranslations("Invitation");
    const { accept, pending, noticeChanges, failure } = useAcceptInvitation(accepting);
    return (
        <>
            <p className="text-sm break-words text-muted-foreground">{t("acceptAs", { email })}</p>
            <NoticeChanged times={noticeChanges} consent={accepting.consent} whatChanged={accepting.whatChanged} />
            <ActionFailure failure={failure} />
            <PendingButton type="button" pending={pending} pendingLabel={t("accepting")} onClick={() => accept()}>
                {t("acceptWithLogin")}
            </PendingButton>
        </>
    );
}
