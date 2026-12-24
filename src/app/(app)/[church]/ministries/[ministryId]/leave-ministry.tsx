"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useServerAction } from "@/hooks/use-server-action";
import { focusSectionTitle } from "@/lib/focus-section-title";
import { removeMinistryPersonAction } from "../actions";

type LeaveMinistryProps = {
    churchId: string;
    ministryId: string;
    ministryName: string;
    /** The viewer's own */
    personId: string;
    /** Without it there is no button. The component stays, so that its dialog still closes and says where the focus goes */
    serving: boolean;
};

/** The viewer stops serving in the Ministry: confirmed, since adding them again is a leader's call. */
export function LeaveMinistry({ churchId, ministryId, ministryName, personId, serving }: LeaveMinistryProps) {
    const t = useTranslations("Ministries");
    const call = useServerAction();
    const confirm = useConfirmDialog();
    const left = useRef(false);

    async function leave() {
        const result = await call(removeMinistryPersonAction, churchId, ministryId, personId);
        left.current = result.ok;
        if (result.ok) toast.success(t("left", { ministry: ministryName }));
        return result;
    }

    /** Its button goes away with what it did: the page's title takes the focus. */
    function focusAfter() {
        if (!left.current) return true;
        left.current = false;
        focusSectionTitle(document.body);
        return false;
    }

    return (
        <>
            {serving && (
                <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={confirm.show}>
                    {t("leave")}
                </Button>
            )}
            <ConfirmDialog
                open={confirm.open}
                onOpenChange={confirm.onOpenChange}
                title={t("leaveTitle", { ministry: ministryName })}
                description={t("leaveDescription")}
                confirmLabel={t("leaveConfirm")}
                destructive
                finalFocus={focusAfter}
                onConfirm={leave}
            />
        </>
    );
}
