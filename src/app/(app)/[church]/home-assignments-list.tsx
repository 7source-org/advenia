"use client";

import { ArrowLeftRightIcon, ForwardIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, memo, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { cn } from "cn";
import { formatLocalDate } from "@/components/format-local-date";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { HOME_ASSIGNMENTS_LIMIT } from "@/features/home/constants";
import type { MinistryAppearance } from "@/features/ministries/schemas";
import type { AssignmentStatus, UrgencyBadge } from "@/features/schedules/schemas";
import type { Service } from "@/features/services/schemas";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { useNextPages } from "@/hooks/use-private-pages";
import { MinistryTile } from "./ministries/ministry-appearance";
import { AssignmentResponseActions } from "./schedules/assignment-response-actions";
import { MyConflictList } from "./schedules/conflict-list";
import type { OwnConflict } from "./schedules/own-conflict";
import { formatServiceHours } from "./services/format-service-hours";

export type HomeAssignmentCardItem = {
    id: string;
    publishedAt: string;
    positionName: string | null;
    status: AssignmentStatus;
    confirmationDeadline: string | null;
    urgencyBadge: UrgencyBadge | null;
    needsResponse: boolean;
    canConfirm: boolean;
    canDecline: boolean;
    canInitiateSwap: boolean;
    swapBlocker: "serviceTimePending" | "serviceStarted" | null;
    service: Pick<Service, "id" | "name" | "localDate" | "startTime" | "endTime" | "endsNextDay" | "status" | "timeStatus">;
    ministry: MinistryAppearance;
    conflicts: OwnConflict[];
    pendingSwap: { id: string; kind: "swap" | "handover" } | null;
};

function UrgencyPill({ badge }: { badge: UrgencyBadge | null }) {
    const t = useTranslations("ChurchHome");
    if (!badge) return null;
    if (badge === "today") return <Badge>{t("urgencyToday")}</Badge>;
    if (badge === "tomorrow") return <Badge variant="secondary">{t("urgencyTomorrow")}</Badge>;
    return <Badge variant="outline">{t("urgencyInTwoDays")}</Badge>;
}

type CardProps = { churchId: string; churchSlug: string; assignment: HomeAssignmentCardItem };

/**
 * An Assignment with what can be done about it. Compared by its content: each read of what "Load more" added brings new
 * objects, and with them every card on screen would render again, with nothing new to show.
 */
const HomeAssignmentCard = memo(
    function HomeAssignmentCard({ churchId, churchSlug, assignment }: CardProps) {
        const schedules = useTranslations("Schedules");
        const services = useTranslations("Services");
        const swaps = useTranslations("Swaps");
        const format = useFormatter();
        const softened = assignment.status === "declined" || assignment.service.status === "cancelled";
        const nameId = `assignment-${assignment.id}-name`;
        const whenId = `assignment-${assignment.id}-when`;
        const describedBy = `${nameId} ${whenId}`;
        return (
            <li
                id={`assignment-${assignment.id}`}
                className={cn(
                    "flex flex-wrap items-start justify-between gap-4 rounded-xl bg-card p-5 text-card-foreground shadow-card",
                    assignment.needsResponse ? "border border-l-4 border-l-primary ring-1 ring-primary/20" : "dark:ring-1 dark:ring-border",
                    softened && "opacity-75",
                )}>
                <div className="flex min-w-0 items-start gap-3">
                    <MinistryTile icon={assignment.ministry.icon} color={assignment.ministry.color} size="sm" />
                    <div className="min-w-0 space-y-1 break-words">
                        <div className="flex flex-wrap items-center gap-2">
                            <Link
                                id={nameId}
                                href={`/${churchSlug}/schedules/${assignment.service.id}/${assignment.ministry.ministryId}`}
                                prefetch={false}
                                className="font-semibold underline-offset-4 hover:underline">
                                {assignment.service.name}
                            </Link>
                            <UrgencyPill badge={assignment.urgencyBadge} />
                            {assignment.needsResponse && <Badge variant="warning">{schedules("needsResponse")}</Badge>}
                            {assignment.status === "pending" && !assignment.needsResponse && (
                                <Badge variant="warning">{schedules("assignmentPending")}</Badge>
                            )}
                            {assignment.status === "confirmed" && <Badge variant="success">{schedules("assignmentConfirmed")}</Badge>}
                            {assignment.status === "declined" && <Badge variant="destructive">{schedules("assignmentDeclined")}</Badge>}
                            {assignment.service.status === "cancelled" && <Badge variant="destructive">{services("cancelled")}</Badge>}
                            {assignment.service.timeStatus === "pending" && <Badge variant="warning">{services("timePending")}</Badge>}
                        </div>
                        <p id={whenId}>
                            {formatLocalDate(format, assignment.service.localDate, "text")}
                            {" · "}
                            {formatServiceHours(format, services, assignment.service)}
                        </p>
                        <p>
                            {assignment.ministry.name}
                            {assignment.positionName ? ` · ${assignment.positionName}` : ""}
                        </p>
                        <MyConflictList conflicts={assignment.conflicts} />
                        {assignment.confirmationDeadline && (
                            <p className="text-sm text-muted-foreground">
                                {schedules("confirmBy", {
                                    date: formatLocalDate(format, assignment.confirmationDeadline, "text"),
                                })}
                            </p>
                        )}
                        {assignment.swapBlocker === "serviceTimePending" && (
                            <p className="text-sm text-muted-foreground">{swaps("homeBlockedTimePending")}</p>
                        )}
                        {assignment.swapBlocker === "serviceStarted" && (
                            <p className="text-sm text-muted-foreground">{swaps("homeBlockedServiceStarted")}</p>
                        )}
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {assignment.pendingSwap ? (
                        <Link
                            href={`/${churchSlug}/swaps?request=${assignment.pendingSwap.id}`}
                            prefetch={false}
                            aria-describedby={describedBy}
                            className={buttonVariants({ variant: "secondary", size: "sm" })}>
                            {assignment.pendingSwap.kind === "swap" ? swaps("swapPendingBadge") : swaps("handoverPendingBadge")}
                        </Link>
                    ) : (
                        assignment.canInitiateSwap && (
                            <>
                                <Link
                                    href={`/${churchSlug}/swaps?new=1&assignmentId=${assignment.id}&kind=swap`}
                                    prefetch={false}
                                    aria-describedby={describedBy}
                                    className={buttonVariants({ variant: "outline", size: "sm" })}>
                                    <ArrowLeftRightIcon className="mr-1.5 size-3.5" aria-hidden="true" />
                                    {swaps("swapAction")}
                                </Link>
                                <Link
                                    href={`/${churchSlug}/swaps?new=1&assignmentId=${assignment.id}&kind=handover`}
                                    prefetch={false}
                                    aria-describedby={describedBy}
                                    className={buttonVariants({ variant: "outline", size: "sm" })}>
                                    <ForwardIcon className="mr-1.5 size-3.5" aria-hidden="true" />
                                    {swaps("handoverAction")}
                                </Link>
                            </>
                        )
                    )}
                    <AssignmentResponseActions
                        churchId={churchId}
                        schedule={{ serviceId: assignment.service.id, ministryId: assignment.ministry.ministryId }}
                        assignmentId={assignment.id}
                        publishedAt={assignment.publishedAt}
                        canConfirm={assignment.canConfirm}
                        canDecline={assignment.canDecline}
                        describedBy={describedBy}
                    />
                </div>
            </li>
        );
    },
    (before, after) => JSON.stringify(before) === JSON.stringify(after),
);

/** "Load more", which goes away with the last page: the focus it had goes to `next`. */
function LoadMore({ next, ...props }: { next: () => HTMLElement | null | undefined } & ComponentProps<typeof PendingButton>) {
    const t = useTranslations("ChurchHome");
    const button = useRef<HTMLButtonElement>(null);
    useFocusWhenGone(button, next);
    return (
        <PendingButton ref={button} type="button" variant="outline" size="sm" pendingLabel={t("loadingMoreAssignments")} {...props}>
            {t("loadMoreAssignments")}
        </PendingButton>
    );
}

/**
 * The reader's own Assignments. The first ones come with the page, which is the one that knows about them; what "Load more"
 * adds is read by the browser, and read again each time the page is.
 */
export function HomeAssignmentsList({
    churchId,
    churchSlug,
    items,
    total,
    pendingCount,
}: {
    churchId: string;
    churchSlug: string;
    items: HomeAssignmentCardItem[];
    total: number;
    pendingCount: number;
}) {
    const t = useTranslations("ChurchHome");
    const router = useRouter();
    const next = useNextPages<HomeAssignmentCardItem>(
        { churchId },
        (page) => `/api/v1/churches/${churchId}/schedules/my-assignments?page=${page}&pageSize=${HOME_ASSIGNMENTS_LIMIT}`,
        { pageSize: HOME_ASSIGNMENTS_LIMIT, total },
    );
    // One that moved in the list can be in two pages: the page's own is the one that stays.
    const added = new Map(next.rows?.map((item) => [item.id, item]));
    for (const { id } of items) added.delete(id);
    const visible = [...items, ...added.values()];

    // Answering an Assignment or a Swap renders the page again, and what was added is then older than it
    const { rows, refresh } = next;
    const rendered = useRef(items);
    useEffect(() => {
        if (rendered.current === items) return;
        rendered.current = items;
        void refresh();
    }, [items, refresh]);
    // Another total means that the list moved since the page was rendered: one of its Assignments may be in no page here.
    const compare = useEffectEvent(() => {
        if (next.total !== total) router.refresh();
    });
    useEffect(() => {
        if (rows) compare();
    }, [rows]);

    /** The last one when more were asked for: the focus then goes to the next, if it is still on the button */
    const askedAt = useRef<string>(undefined);
    const asker = useRef<HTMLDivElement>(null);
    const lastId = visible.at(-1)?.id;
    const firstNew = () => document.getElementById(`assignment-${askedAt.current}`)?.nextElementSibling?.querySelector("a");
    useLayoutEffect(() => {
        if (!askedAt.current || next.adding || lastId === askedAt.current) return;
        // With the last page the button is gone, and `LoadMore` moves the focus
        if (!asker.current) return;
        if (asker.current.contains(document.activeElement)) firstNew()?.focus();
        askedAt.current = undefined;
    }, [next.adding, lastId]);

    return (
        <section aria-labelledby="upcoming-assignments" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <h2 id="upcoming-assignments" className="type-heading">
                        {t("upcomingAssignmentsTitle")}
                    </h2>
                    {pendingCount > 0 && <Badge variant="warning">{t("needsResponseCount", { count: pendingCount })}</Badge>}
                </div>
                <Link href={`/${churchSlug}/schedules`} prefetch={false} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    {t("viewAllSchedules")}
                </Link>
            </div>

            {visible.length === 0 ? (
                <div className="rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border p-6 text-base text-muted-foreground">
                    {t("noUpcomingAssignments")}
                </div>
            ) : (
                <>
                    <ul className="space-y-3">
                        {visible.map((assignment) => (
                            <HomeAssignmentCard key={assignment.id} churchId={churchId} churchSlug={churchSlug} assignment={assignment} />
                        ))}
                    </ul>
                    {next.hasMore && (
                        <div ref={asker} className="flex flex-col items-center gap-1.5 pt-1">
                            {next.failed && (
                                <p role="alert" className="text-sm text-destructive">
                                    {t("loadMoreError")}
                                </p>
                            )}
                            <LoadMore
                                pending={next.adding}
                                next={firstNew}
                                onClick={() => {
                                    askedAt.current = lastId;
                                    next.more();
                                }}
                            />
                        </div>
                    )}
                </>
            )}
        </section>
    );
}
