"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { respondToAssignmentAction } from "@/app/(app)/[church]/schedules/actions";
import { describeServiceTime } from "@/components/unavailability/describe-unavailability";
import { Badge } from "@/components/ui/badge";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { assignmentRole } from "@/features/notifications/schemas";
import type { AffectedAssignment } from "@/features/unavailability/schemas";
import { useFormDialog } from "@/hooks/use-form-dialog";
import { useServerAction } from "@/hooks/use-server-action";

type DeclineOfferDialogProps = {
    /** The published Assignments the Unavailability just saved covers; empty: closed */
    assignments: AffectedAssignment[];
    onClose: () => void;
};

/**
 * The offer to decline over a saved Unavailability: "You are scheduled at these times", each Assignment ticked to
 * decline. "Decline N" declines the ticked ones one by one through the ordinary decline, reporting any that could no
 * longer be declined; "Keep all" or closing keeps them. The Unavailability stays saved either way.
 */
export function DeclineOfferDialog({ assignments, onClose }: DeclineOfferDialogProps) {
    const { open, opening, onOpenChange } = useFormDialog({ open: assignments.length > 0, onOpenChange: (next) => !next && onClose() });
    // The last offer stays while the dialog fades out
    const [shown, setShown] = useState(assignments);
    if (open && assignments !== shown) setShown(assignments);
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg">
                {/* Mounted anew by each offer, so every Assignment starts ticked */}
                <DeclineOffer key={opening} assignments={shown} onClose={onClose} />
            </DialogContent>
        </Dialog>
    );
}

function DeclineOffer({ assignments, onClose }: DeclineOfferDialogProps) {
    const t = useTranslations("Unavailability");
    const call = useServerAction();
    const format = useFormatter();
    const id = useId();
    const [ticked, setTicked] = useState(() => new Set(assignments.map(({ id }) => id)));
    const [pending, start] = useTransition();
    const when = (assignment: AffectedAssignment) => describeServiceTime(format, t, assignment.service);

    const toggle = (assignmentId: string, checked: boolean) =>
        setTicked((current) => {
            const next = new Set(current);
            if (checked) next.add(assignmentId);
            else next.delete(assignmentId);
            return next;
        });

    const decline = () =>
        start(async () => {
            let declined = 0;
            for (const assignment of assignments.filter(({ id }) => ticked.has(id))) {
                const result = await call(
                    respondToAssignmentAction,
                    assignment.church.id,
                    { serviceId: assignment.service.id, ministryId: assignment.ministry.id },
                    assignment.id,
                    "decline",
                    assignment.publishedAt.toISOString(),
                );
                if (result.ok) declined += 1;
                else toast.error(t("offerFailed", { service: assignment.service.name, when: when(assignment), error: result.error }));
            }
            if (declined) toast.success(t("offerDeclined", { count: declined }));
            onClose();
        });

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("offerTitle")}</DialogTitle>
                <DialogDescription>{t("offerDescription")}</DialogDescription>
            </DialogHeader>
            <ul className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
                {assignments.map((assignment) => {
                    const box = `${id}-${assignment.id}`;
                    return (
                        <li key={assignment.id} className="flex items-start gap-3 rounded-lg border p-3">
                            {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                            <Checkbox
                                id={box}
                                aria-labelledby={`${box}-label ${box}-service`}
                                className="mt-0.5"
                                checked={ticked.has(assignment.id)}
                                disabled={pending}
                                onCheckedChange={(checked) => toggle(assignment.id, checked === true)}
                            />
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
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
                            </div>
                            <Badge variant={assignment.status === "confirmed" ? "secondary" : "outline"}>
                                {t(assignment.status === "confirmed" ? "offerConfirmed" : "offerPending")}
                            </Badge>
                        </li>
                    );
                })}
            </ul>
            <DialogFooter>
                <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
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
