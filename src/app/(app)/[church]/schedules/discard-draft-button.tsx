"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import type { ScheduleKey } from "@/features/schedules/schemas";
import { discardDraftAction } from "./actions";

export function DiscardDraftButton({ churchId, schedule, version }: { churchId: string; schedule: ScheduleKey; version: string }) {
    const t = useTranslations("Schedules");
    const confirm = useConfirmDialog();
    return (
        <>
            <Button type="button" variant="outline" onClick={confirm.show}>
                {t("discard")}
            </Button>
            <ConfirmDialog
                {...confirm}
                title={t("discardTitle")}
                description={t("discardDescription")}
                confirmLabel={t("discard")}
                destructive
                onConfirm={async () => {
                    const result = await discardDraftAction(churchId, schedule, version);
                    if (result.ok) toast.success(t("discarded"));
                    else toast.error(result.error);
                }}
            />
        </>
    );
}
