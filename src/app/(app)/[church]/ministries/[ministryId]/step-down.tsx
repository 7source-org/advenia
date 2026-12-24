"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useServerAction } from "@/hooks/use-server-action";
import { removeMinistryLeaderAction } from "../actions";

/** The viewer stops leading the Ministry: confirmed, since naming them again is someone else's call. */
export function StepDown({
    churchId,
    ministryId,
    ministryName,
    personId,
}: {
    churchId: string;
    ministryId: string;
    ministryName: string;
    /** The viewer's own */
    personId: string;
}) {
    const t = useTranslations("Ministries");
    const call = useServerAction();
    const confirm = useConfirmDialog();

    async function stepDown() {
        const result = await call(removeMinistryLeaderAction, churchId, ministryId, personId);
        if (result.ok) toast.success(t("steppedDown", { ministry: ministryName }));
        return result;
    }

    return (
        <>
            <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={confirm.show}>
                {t("stepDown")}
            </Button>
            <ConfirmDialog
                open={confirm.open}
                onOpenChange={confirm.onOpenChange}
                title={t("stepDownTitle", { ministry: ministryName })}
                description={t("stepDownDescription")}
                confirmLabel={t("stepDownConfirm")}
                destructive
                onConfirm={stepDown}
            />
        </>
    );
}
