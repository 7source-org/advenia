"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { removeScheduleAction } from "./actions";
import type { ScheduleControls } from "./staffing-controls";

export function RemoveScheduleButton({ churchId, schedule, version }: ScheduleControls) {
    const t = useTranslations("Schedules");
    const confirm = useConfirmDialog();
    return (
        <>
            <Button type="button" variant="outline" onClick={confirm.show}>
                {t("removeSchedule")}
            </Button>
            <ConfirmDialog
                {...confirm}
                title={t("removeScheduleTitle")}
                description={t("removeScheduleDescription")}
                confirmLabel={t("removeSchedule")}
                destructive
                onConfirm={async () => {
                    const result = await removeScheduleAction(churchId, schedule, version);
                    if (result.ok) toast.success(t("scheduleRemoved"));
                    else toast.error(result.error);
                }}
            />
        </>
    );
}
