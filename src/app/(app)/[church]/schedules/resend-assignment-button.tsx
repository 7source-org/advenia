"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import type { ScheduleKey } from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { resendAssignmentAction } from "./actions";

/** Resends an Assignment's Notification to its Person (after fixing their contact), confirmed first. */
export function ResendAssignmentButton({
    churchId,
    schedule,
    assignmentId,
    name,
}: {
    churchId: string;
    schedule: ScheduleKey;
    assignmentId: string;
    name: string;
}) {
    const t = useTranslations("Schedules");
    const call = useServerAction();
    const confirm = useConfirmDialog();
    return (
        <>
            <Button type="button" size="sm" variant="outline" onClick={confirm.show} aria-label={t("resendFor", { name })}>
                {t("resend")}
            </Button>
            <ConfirmDialog
                {...confirm}
                title={t("resendTitle")}
                description={t("resendDescription", { name })}
                confirmLabel={t("resend")}
                onConfirm={async () => {
                    const result = await call(resendAssignmentAction, churchId, schedule, assignmentId);
                    if (result.ok) toast.success(t("resentToast"));
                    return result;
                }}
            />
        </>
    );
}
