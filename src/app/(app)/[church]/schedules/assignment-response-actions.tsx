"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import type { ScheduleKey } from "@/features/schedules/schemas";
import { respondToAssignmentAction } from "./actions";

export function AssignmentResponseActions({
    churchId,
    schedule,
    assignmentId,
    publishedAt,
    canConfirm,
    canDecline,
    onResponded,
}: {
    churchId: string;
    schedule: ScheduleKey;
    assignmentId: string;
    publishedAt: string;
    canConfirm: boolean;
    canDecline: boolean;
    onResponded?: () => void;
}) {
    const t = useTranslations("Schedules");
    const [pending, start] = useTransition();
    const declineConfirm = useConfirmDialog();

    if (!canConfirm && !canDecline) return null;

    function confirmAssignment() {
        start(async () => {
            const result = await respondToAssignmentAction(churchId, schedule, assignmentId, "confirm", publishedAt);
            if (result.ok) {
                toast.success(t("assignmentConfirmedToast"));
                onResponded?.();
            } else {
                toast.error(result.error);
            }
        });
    }

    return (
        <div className="flex flex-wrap items-center gap-2">
            {canConfirm && (
                <Button type="button" size="sm" disabled={pending} onClick={confirmAssignment}>
                    {pending ? t("confirming") : t("confirm")}
                </Button>
            )}
            {canDecline && (
                <>
                    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={declineConfirm.show}>
                        {t("decline")}
                    </Button>
                    <ConfirmDialog
                        {...declineConfirm}
                        title={t("declineTitle")}
                        description={t("declineDescription")}
                        confirmLabel={t("decline")}
                        destructive
                        onConfirm={async () => {
                            const result = await respondToAssignmentAction(churchId, schedule, assignmentId, "decline", publishedAt);
                            if (result.ok) {
                                toast.success(t("assignmentDeclinedToast"));
                                onResponded?.();
                            } else {
                                toast.error(result.error);
                            }
                        }}
                    />
                </>
            )}
        </div>
    );
}
