"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { publishScheduleAction } from "./actions";
import type { ScheduleControls } from "./staffing-controls";

/** `conflictCount`: the Assignments in Conflict, which the confirmation mentions without blocking. */
export function PublishScheduleButton({ churchId, schedule, version, conflictCount = 0 }: ScheduleControls & { conflictCount?: number }) {
    const t = useTranslations("Schedules");
    const confirm = useConfirmDialog();
    return (
        <>
            <Button type="button" onClick={confirm.show}>
                {t("publish")}
            </Button>
            <ConfirmDialog
                {...confirm}
                title={t("publishTitle")}
                description={
                    conflictCount > 0
                        ? `${t("publishDescription")} ${t("publishWithConflicts", { count: conflictCount })}`
                        : t("publishDescription")
                }
                confirmLabel={t("publish")}
                onConfirm={async () => {
                    const result = await publishScheduleAction(churchId, schedule, version);
                    if (result.ok) toast.success(t("publishedToast"));
                    else toast.error(result.error);
                }}
            />
        </>
    );
}
