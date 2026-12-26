import { ArrowLeftRightIcon, ForwardIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { Schedule } from "@/features/schedules/schemas";
import { AssignmentResponseActions } from "./assignment-response-actions";
import { ConflictBadges, ConflictList, type ConflictDetails } from "./conflict-list";
import { formatPersonContact } from "./format-contact";
import { ResendAssignmentButton } from "./resend-assignment-button";
import { AssignmentControls, type ScheduleControls } from "./staffing-controls";

type Position = Schedule["positions"][number];
type Assignment = Position["assignments"][number];

type ListProps = {
    assignments: Assignment[];
    country: string;
    positionName: string;
    controls: ScheduleControls;
    destinations: ReadonlyArray<Pick<Position, "positionId" | "name">>;
    /** The period and reason behind the Conflicts the reader may read */
    details?: ConflictDetails;
};

/** Who serves in a Position of the plan: they answer, swap and are told again from here. */
export async function PositionAssignments({
    churchSlug,
    publishedAt,
    ...list
}: ListProps & {
    churchSlug: string;
    /** When the Schedule was published; a Draft has nothing to answer yet */
    publishedAt?: string;
}) {
    const t = await getTranslations("Schedules");
    const { churchId, schedule } = list.controls;
    return (
        <Assignments {...list} pendingSwap={(assignment) => <PendingSwap assignment={assignment} churchSlug={churchSlug} />}>
            {(assignment) => {
                const personName = nameOf(assignment, t);
                return (
                    <>
                        <SwapLinks
                            assignment={assignment}
                            personName={personName}
                            churchSlug={churchSlug}
                            ministryId={schedule.ministryId}
                        />
                        {publishedAt && (assignment.canConfirm || assignment.canDecline) && (
                            <AssignmentResponseActions
                                churchId={churchId}
                                schedule={schedule}
                                assignmentId={assignment.id}
                                publishedAt={publishedAt}
                                canConfirm={assignment.canConfirm}
                                canDecline={assignment.canDecline}
                                of={personName}
                            />
                        )}
                        {assignment.canResend && (
                            <ResendAssignmentButton
                                churchId={churchId}
                                schedule={schedule}
                                assignmentId={assignment.id}
                                name={personName}
                            />
                        )}
                    </>
                );
            }}
        </Assignments>
    );
}

/** Who still serves in a Position that left the plan: the only thing to do is move or remove them. */
export function UnresolvedAssignments(list: ListProps) {
    return <Assignments {...list} />;
}

const nameOf = ({ person, awaitingConsent }: Assignment, t: Awaited<ReturnType<typeof getTranslations<"Schedules">>>) =>
    person?.name ?? (awaitingConsent ? t("nameUnavailable") : t("removedPerson"));

/** The rows both lists share. `children` gives what a row offers besides moving and removing. */
async function Assignments({
    assignments,
    country,
    positionName,
    controls,
    destinations,
    details = {},
    pendingSwap,
    children,
}: ListProps & { pendingSwap?: (assignment: Assignment) => ReactNode; children?: (assignment: Assignment) => ReactNode }) {
    if (!assignments.length) return null;
    const t = await getTranslations("Schedules");

    return (
        <ul className="divide-y">
            {assignments.map((assignment) => {
                const personName = nameOf(assignment, t);
                const contact = assignment.person ? formatPersonContact(assignment.person, country) : "";
                return (
                    <li key={assignment.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0 space-y-1 break-words">
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="font-medium">{personName}</p>
                                {assignment.status === "pending" && <Badge variant="outline">{t("assignmentPending")}</Badge>}
                                {assignment.overdue && <Badge variant="destructive">{t("assignmentOverdue")}</Badge>}
                                {assignment.status === "confirmed" && <Badge variant="secondary">{t("assignmentConfirmed")}</Badge>}
                                {assignment.status === "declined" && <Badge variant="destructive">{t("assignmentDeclined")}</Badge>}
                                {assignment.notNotified && <Badge variant="destructive">{t("notNotified")}</Badge>}
                                {assignment.person && assignment.awaitingConsent && (
                                    <Badge variant="secondary">{t("awaitingConsent")}</Badge>
                                )}
                                {pendingSwap?.(assignment)}
                                <ConflictBadges conflicts={assignment.conflicts} />
                            </div>
                            {contact && <p className="text-sm text-muted-foreground">{contact}</p>}
                            {assignment.conflicts && <ConflictList conflicts={assignment.conflicts} details={details} />}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            {children?.(assignment)}
                            {assignment.canManage && (
                                <AssignmentControls
                                    key={destinations.map(({ positionId }) => positionId).join(",")}
                                    {...controls}
                                    assignmentId={assignment.id}
                                    personName={personName}
                                    positionName={positionName}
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

async function PendingSwap({ assignment: { pendingSwap }, churchSlug }: { assignment: Assignment; churchSlug: string }) {
    if (!pendingSwap) return null;
    const t = await getTranslations("Swaps");
    return (
        <Link href={`/${churchSlug}/swaps?request=${pendingSwap.id}`} prefetch={false} className={badgeVariants({ variant: "secondary" })}>
            {t(pendingSwap.kind === "swap" ? "swapPendingBadge" : "handoverPendingBadge")}
        </Link>
    );
}

/** Swapping or handing over one's own Assignment, or proposing a Swap for someone else's. */
async function SwapLinks({
    assignment: { id, canInitiateSwap, proposeSwapAssignmentId },
    personName,
    churchSlug,
    ministryId,
}: {
    assignment: Assignment;
    personName: string;
    churchSlug: string;
    ministryId: string;
}) {
    const t = await getTranslations("Swaps");
    const composer = `/${churchSlug}/swaps?new=1`;
    const className = buttonVariants({ variant: "outline", size: "sm" });
    return (
        <>
            {canInitiateSwap && (
                <>
                    <Link
                        href={`${composer}&assignmentId=${id}&kind=swap`}
                        prefetch={false}
                        aria-label={`${t("swapAction")} ${personName}`}
                        className={className}>
                        <ArrowLeftRightIcon className="mr-1.5 size-3.5" aria-hidden="true" />
                        {t("swapAction")}
                    </Link>
                    <Link
                        href={`${composer}&assignmentId=${id}&kind=handover`}
                        prefetch={false}
                        aria-label={`${t("handoverAction")} ${personName}`}
                        className={className}>
                        <ForwardIcon className="mr-1.5 size-3.5" aria-hidden="true" />
                        {t("handoverAction")}
                    </Link>
                </>
            )}
            {proposeSwapAssignmentId && (
                <Link
                    href={`${composer}&kind=swap&targetAssignmentId=${id}&ministryId=${ministryId}&assignmentId=${proposeSwapAssignmentId}`}
                    prefetch={false}
                    aria-label={`${t("proposeSwapAction")} ${personName}`}
                    className={className}>
                    <ArrowLeftRightIcon className="mr-1.5 size-3.5" aria-hidden="true" />
                    {t("proposeSwapAction")}
                </Link>
            )}
        </>
    );
}
