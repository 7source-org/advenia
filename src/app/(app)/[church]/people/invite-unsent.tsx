"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { sendUnsentInvitationsAction } from "./actions";

/** For an imported Church: how many people had a login before and weren't invited yet, and inviting them all at once. */
export function InviteUnsent({ churchId, count }: { churchId: string; count: number }) {
    const t = useTranslations("People");
    const confirm = useConfirmDialog();

    const send = async () => {
        const result = await sendUnsentInvitationsAction(churchId);
        if (result.ok) toast.success(t("inviteUnsentQueued", { count: result.data.count }));
        else toast.error(result.error);
    };

    return (
        <section aria-label={t("inviteUnsent")} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
            <p>{t("inviteUnsentDescription", { count })}</p>
            <Button onClick={confirm.show}>{t("inviteUnsent")}</Button>
            <ConfirmDialog
                open={confirm.open}
                onOpenChange={confirm.onOpenChange}
                title={t("inviteUnsent")}
                description={t("inviteUnsentConfirmation")}
                confirmLabel={t("inviteUnsentConfirm")}
                onConfirm={send}
            />
        </section>
    );
}
