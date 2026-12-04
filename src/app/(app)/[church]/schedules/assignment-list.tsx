import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import type { Schedule, ScheduleKey } from "@/features/schedules/schemas";
import { AssignmentResponseActions } from "./assignment-response-actions";
import { ConflictList, type ConflictDetails } from "./conflict-list";
import { formatPersonContact } from "./format-contact";
import { ResendAssignmentButton } from "./resend-assignment-button";
import { AssignmentControls, type ScheduleControls } from "./staffing-controls";

type Position = Schedule["positions"][number];

export async function AssignmentList({
    assignments,
    country,
    churchId,
    scheduleKey,
    publishedAt,
    controls,
    destinations,
    details = {},
}: {
    assignments: Position["assignments"];
    country: string;
    churchId?: string;
    scheduleKey?: ScheduleKey;
    publishedAt?: string;
    controls: ScheduleControls;
    destinations: ReadonlyArray<Pick<Position, "positionId" | "name">>;
    /** The period and reason behind the Conflicts the reader may read */
    details?: ConflictDetails;
}) {
    if (!assignments.length) return null;
    const t = await getTranslations("Schedules");

    return (
        <ul className="divide-y">
            {assignments.map((assignment) => {
                const contact = assignment.person ? formatPersonContact(assignment.person, country) : "";
                const label = assignment.person?.name ?? (assignment.awaitingConsent ? t("nameUnavailable") : t("removedPerson"));
                return (
                    <li key={assignment.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0 space-y-1 break-words">
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="font-medium">{label}</p>
                                {assignment.status === "pending" && <Badge variant="outline">{t("assignmentPending")}</Badge>}
                                {assignment.overdue && <Badge variant="destructive">{t("assignmentOverdue")}</Badge>}
                                {assignment.status === "confirmed" && <Badge variant="secondary">{t("assignmentConfirmed")}</Badge>}
                                {assignment.status === "declined" && <Badge variant="destructive">{t("assignmentDeclined")}</Badge>}
                                {assignment.notNotified && <Badge variant="destructive">{t("notNotified")}</Badge>}
                                {assignment.person && assignment.awaitingConsent && (
                                    <Badge variant="secondary">{t("awaitingConsent")}</Badge>
                                )}
                                {assignment.conflicts?.some(({ kind }) => kind === "unavailable") && (
                                    <Badge variant="destructive">{t("unavailableBadge")}</Badge>
                                )}
                                {assignment.conflicts?.some(({ kind }) => kind === "assigned") && (
                                    <Badge variant="destructive">{t("assignedBadge")}</Badge>
                                )}
                            </div>
                            {contact && <p className="text-sm text-muted-foreground">{contact}</p>}
                            {assignment.conflicts && <ConflictList conflicts={assignment.conflicts} details={details} />}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            {churchId && scheduleKey && publishedAt && (assignment.canConfirm || assignment.canDecline) && (
                                <AssignmentResponseActions
                                    churchId={churchId}
                                    schedule={scheduleKey}
                                    assignmentId={assignment.id}
                                    publishedAt={publishedAt}
                                    canConfirm={assignment.canConfirm}
                                    canDecline={assignment.canDecline}
                                />
                            )}
                            {churchId && scheduleKey && assignment.canResend && (
                                <ResendAssignmentButton
                                    churchId={churchId}
                                    schedule={scheduleKey}
                                    assignmentId={assignment.id}
                                    name={label}
                                />
                            )}
                            {assignment.canManage && (
                                <AssignmentControls
                                    key={`${controls.version}:${destinations.map(({ positionId }) => positionId).join(",")}`}
                                    {...controls}
                                    assignment={assignment}
                                    destinations={destinations}
                                />
                            )}
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}
