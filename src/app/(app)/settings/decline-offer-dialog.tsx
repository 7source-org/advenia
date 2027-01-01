"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { FormDialog, useDialogForm } from "@/components/form-dialog";
import { describeServiceTime } from "@/components/unavailability/describe-unavailability";
import { Badge } from "@/components/ui/badge";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { assignmentRole } from "@/features/notifications/schemas";
import type { AffectedAssignment } from "@/features/unavailability/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { declineMyAssignmentsAction } from "./actions";

type DeclineOfferDialogProps = {
    /** The published Assignments the Unavailability just saved covers; empty: closed */
    assignments: AffectedAssignment[];
    onClose: () => void;
};

/**
 * The offer to decline over a saved Unavailability: "You are scheduled at these times", each Assignment ticked to
 * decline. "Decline N" declines the ticked ones, each as an ordinary decline. The ones that could not be declined stay in
 * the dialog with why, still ticked to try again, beside the ones the person kept. "Keep all" or closing keeps them. The
 * Unavailability stays saved either way.
 */
export function DeclineOfferDialog({ assignments, onClose }: DeclineOfferDialogProps) {
    return (
        <FormDialog open={assignments.length > 0} onOpenChange={(open) => !open && onClose()} className="sm:max-w-lg">
            <DeclineOffer assignments={assignments} />
        </FormDialog>
    );
}

function DeclineOffer({ assignments }: Pick<DeclineOfferDialogProps, "assignments">) {
    const t = useTranslations("Unavailability");
    const call = useServerAction();
    const format = useFormatter();
    const now = useNow();
    const id = useId();
    // As offered, less what was declined: the parent's list empties while the dialog fades out
    const [remaining, setRemaining] = useState(assignments);
    const [ticked, setTicked] = useState(() => new Set(assignments.map(({ id }) => id)));
    /** Why the last attempt left each one as it was, by Assignment */
    const [refusals, setRefusals] = useState<Record<string, string>>({});
    const [failure, setFailure] = useState<{ error: string; code?: string }>();
    const [pending, start] = useTransition();
    // Unticking is no change to ask about: closing keeps every Assignment
    const { close } = useDialogForm({ dirty: false, saving: pending });
    const when = (assignment: AffectedAssignment) => describeServiceTime(format, t, assignment.service, now);

    const toggle = (assignmentId: string, checked: boolean) =>
        setTicked((current) => {
            const next = new Set(current);
            if (checked) next.add(assignmentId);
            else next.delete(assignmentId);
            return next;
        });

    const decline = () =>
        start(async () => {
            setFailure(undefined);
            const chosen = remaining.filter(({ id }) => ticked.has(id));
            const result = await call(
                declineMyAssignmentsAction,
                chosen.map(({ id, publishedAt }) => ({ id, publishedAt: publishedAt.toISOString() })),
            );
            if (!result.ok) return setFailure(result);
            const { declined, failed } = result.data;
            if (declined.length) toast.success(t("offerDeclined", { count: declined.length }));
            if (!failed.length) return close();
            setRemaining((current) => current.filter(({ id }) => !declined.includes(id)));
            setTicked(new Set(failed.map(({ id }) => id)));
            setRefusals(Object.fromEntries(failed.map(({ id, error }) => [id, error])));
            setFailure({ error: t("offerFailed", { count: failed.length }) });
        });

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("offerTitle")}</DialogTitle>
                <DialogDescription>{t("offerDescription")}</DialogDescription>
            </DialogHeader>
            <ul className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
                {remaining.map((assignment) => {
                    const box = `${id}-${assignment.id}`;
                    const refusal = refusals[assignment.id];
                    return (
                        <li key={assignment.id} className="flex items-start gap-3 rounded-lg border p-3">
                            {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                            <Checkbox
                                id={box}
                                aria-labelledby={`${box}-label ${box}-service`}
                                aria-describedby={refusal && `${box}-refusal`}
                                className="mt-0.5"
                                checked={ticked.has(assignment.id)}
                                disabled={pending}
                                onCheckedChange={(checked) => toggle(assignment.id, checked === true)}
                            />
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-base">
                                <span id={`${box}-label`} className="sr-only">
                                    {t("offerDecline")}
                                </span>
                                <label id={`${box}-service`} htmlFor={box} className="font-medium">
                                    {t("offerService", { service: assignment.service.name, when: when(assignment) })}
                                </label>
                                <span className="text-muted-foreground">
                                    {t("offerPlace", {
                                        church: assignment.church.name,
                                        role: assignmentRole({ ministry: assignment.ministry.name, position: assignment.position }),
                                    })}
                                </span>
                                {refusal && (
                                    <span id={`${box}-refusal`} className="text-destructive">
                                        {refusal}
                                    </span>
                                )}
                            </div>
                            <Badge variant={assignment.status === "confirmed" ? "secondary" : "outline"}>
                                {t(assignment.status === "confirmed" ? "offerConfirmed" : "offerPending")}
                            </Badge>
                        </li>
                    );
                })}
            </ul>
            <ActionFailure failure={failure} />
            <DialogFooter>
                <Button type="button" variant="outline" disabled={pending} onClick={close}>
                    {t("offerKeepAll")}
                </Button>
                <PendingButton
                    type="button"
                    variant="destructive"
                    pending={pending}
                    pendingLabel={t("offerDeclining")}
                    disabled={ticked.size === 0}
                    onClick={decline}>
                    {t("offerDeclineCount", { count: ticked.size })}
                </PendingButton>
            </DialogFooter>
        </>
    );
}
