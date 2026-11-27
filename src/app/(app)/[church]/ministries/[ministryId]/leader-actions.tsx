"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import type { MinistryLeader } from "@/features/ministries/schemas";
import { removeMinistryLeaderAction } from "../actions";

type LeaderActionsProps = {
    churchId: string;
    ministryId: string;
    ministryName: string;
    leader: MinistryLeader;
    /** The leader is the viewer: removing is stepping down */
    self: boolean;
};

/** Remove a leader, or step down from leading — confirmed, since naming again is someone else's call. */
export function LeaderActions({ churchId, ministryId, ministryName, leader, self }: LeaderActionsProps) {
    const t = useTranslations("Ministries");
    const confirm = useConfirmDialog();

    async function remove() {
        const result = await removeMinistryLeaderAction(churchId, ministryId, leader.personId);
        if (!result.ok) return void toast.error(result.error);
        toast.success(
            self ? t("steppedDown", { ministry: ministryName }) : t("leaderRemoved", { name: leader.name, ministry: ministryName }),
        );
    }

    return (
        <>
            <Button
                variant="outline"
                size="sm"
                onClick={confirm.show}
                aria-label={self ? undefined : t("removeLeaderFor", { name: leader.name })}>
                {self ? t("stepDown") : t("removeLeader")}
            </Button>
            <ConfirmDialog
                open={confirm.open}
                onOpenChange={confirm.onOpenChange}
                title={
                    self
                        ? t("stepDownTitle", { ministry: ministryName })
                        : t("removeLeaderTitle", { name: leader.name, ministry: ministryName })
                }
                description={self ? t("stepDownDescription") : t("removeLeaderDescription")}
                confirmLabel={self ? t("stepDownConfirm") : t("removeLeaderConfirm")}
                destructive
                onConfirm={remove}
            />
        </>
    );
}
