"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useServerAction } from "@/hooks/use-server-action";
import { removeMinistryPersonAction } from "../actions";

type ServingActionsProps = {
    churchId: string;
    ministryId: string;
    ministryName: string;
    person: { personId: string; name: string };
    /** The person is the viewer: removing is leaving the Ministry */
    self: boolean;
};

/** Remove someone from who serves, or leave the Ministry — confirmed, since adding again is a leader's call. */
export function ServingActions({ churchId, ministryId, ministryName, person, self }: ServingActionsProps) {
    const t = useTranslations("Ministries");
    const call = useServerAction();
    const confirm = useConfirmDialog();

    async function remove() {
        const result = await call(removeMinistryPersonAction, churchId, ministryId, person.personId);
        if (!result.ok) return result;
        toast.success(self ? t("left", { ministry: ministryName }) : t("personRemoved", { name: person.name, ministry: ministryName }));
        return result;
    }

    return (
        <>
            <Button
                variant="outline"
                size="sm"
                onClick={confirm.show}
                aria-label={self ? undefined : t("removePersonFor", { name: person.name })}>
                {self ? t("leave") : t("removePerson")}
            </Button>
            <ConfirmDialog
                open={confirm.open}
                onOpenChange={confirm.onOpenChange}
                title={
                    self
                        ? t("leaveTitle", { ministry: ministryName })
                        : t("removePersonTitle", { name: person.name, ministry: ministryName })
                }
                description={self ? t("leaveDescription") : t("removePersonDescription")}
                confirmLabel={self ? t("leaveConfirm") : t("removePersonConfirm")}
                destructive
                onConfirm={remove}
            />
        </>
    );
}
