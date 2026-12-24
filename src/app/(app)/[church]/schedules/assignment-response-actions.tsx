"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import type { ScheduleKey } from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { respondToAssignmentAction } from "./actions";

export function AssignmentResponseActions({
    churchId,
    schedule,
    assignmentId,
    publishedAt,
    canConfirm,
    canDecline,
    onResponded,
    describedBy,
}: {
    churchId: string;
    schedule: ScheduleKey;
    assignmentId: string;
    publishedAt: string;
    canConfirm: boolean;
    canDecline: boolean;
    onResponded?: () => void;
    /** Ids of what tells this Assignment from the others on screen */
    describedBy?: string;
}) {
    const t = useTranslations("Schedules");
    const call = useServerAction();
    const [pending, start] = useTransition();
    const declineConfirm = useConfirmDialog();

    if (!canConfirm && !canDecline) return null;

    function confirmAssignment() {
        start(async () => {
            const result = await call(respondToAssignmentAction, churchId, schedule, assignmentId, "confirm", publishedAt);
            if (result.ok) {
                toast.success(t("assignmentConfirmedToast"));
                onResponded?.();
            } else {
                toastFailure(result);
            }
        });
    }

    return (
        <div className="flex flex-wrap items-center gap-2">
            {canConfirm && (
                <PendingButton
                    type="button"
                    size="sm"
                    aria-describedby={describedBy}
                    pending={pending}
                    pendingLabel={t("confirming")}
                    onClick={confirmAssignment}>
                    {t("confirm")}
                </PendingButton>
            )}
            {canDecline && (
                <>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-describedby={describedBy}
                        disabled={pending}
                        onClick={declineConfirm.show}>
                        {t("decline")}
                    </Button>
                    <ConfirmDialog
                        {...declineConfirm}
                        title={t("declineTitle")}
                        description={t("declineDescription")}
                        confirmLabel={t("decline")}
                        destructive
                        onConfirm={async () => {
                            const result = await call(respondToAssignmentAction, churchId, schedule, assignmentId, "decline", publishedAt);
                            if (result.ok) {
                                toast.success(t("assignmentDeclinedToast"));
                                onResponded?.();
                            }
                            return result;
                        }}
                    />
                </>
            )}
        </div>
    );
}
