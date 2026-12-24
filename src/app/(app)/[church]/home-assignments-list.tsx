"use client";

import { ArrowLeftRightIcon, ForwardIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { HOME_ASSIGNMENTS_LIMIT } from "@/features/home/constants";
import type { MinistryAppearance } from "@/features/ministries/schemas";
import type { AssignmentStatus, Conflict, UrgencyBadge } from "@/features/schedules/schemas";
import type { Service } from "@/features/services/schemas";
import { MinistryTile } from "./ministries/ministry-appearance";
import { AssignmentResponseActions } from "./schedules/assignment-response-actions";
import { MyConflictList } from "./schedules/conflict-list";
import { formatServiceHours } from "./services/format-service-hours";

export type HomeAssignmentCardItem = {
    id: string;
    scheduleId: string;
    publishedAt: string;
    positionId: string;
    positionName: string | null;
    status: AssignmentStatus;
    confirmationDeadline: string | null;
    urgencyBadge: UrgencyBadge | null;
    needsResponse: boolean;
    canConfirm: boolean;
    canDecline: boolean;
    canInitiateSwap: boolean;
    swapBlocker: "serviceTimePending" | "serviceStarted" | null;
    service: Pick<Service, "id" | "name" | "localDate" | "startTime" | "endTime" | "endsNextDay" | "timeZone" | "status" | "timeStatus">;
    ministry: MinistryAppearance;
    conflicts: Conflict[];
    pendingSwap: { id: string; kind: "swap" | "handover" } | null;
};

function UrgencyPill({ badge }: { badge: UrgencyBadge | null }) {
    const t = useTranslations("ChurchHome");
    if (!badge) return null;
    if (badge === "today") return <Badge>{t("urgencyToday")}</Badge>;
    if (badge === "tomorrow") return <Badge variant="secondary">{t("urgencyTomorrow")}</Badge>;
    return <Badge variant="outline">{t("urgencyInTwoDays")}</Badge>;
}

export function HomeAssignmentsList({
    churchId,
    churchSlug,
    initialItems,
    initialTotal,
    pendingCount,
    initialHasMore,
}: {
    churchId: string;
    churchSlug: string;
    initialItems: HomeAssignmentCardItem[];
    initialTotal: number;
    pendingCount: number;
    initialHasMore: boolean;
}) {
    const t = useTranslations("ChurchHome");
    const schedules = useTranslations("Schedules");
    const services = useTranslations("Services");
    const swaps = useTranslations("Swaps");
    const format = useFormatter();

    const [extraItems, setExtraItems] = useState<HomeAssignmentCardItem[]>([]);
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(initialTotal);
    const [hasMore, setHasMore] = useState(initialHasMore);
    const [loadingMore, setLoadingMore] = useState(false);

    const initialIds = new Set(initialItems.map((item) => item.id));
    const visibleItems = [...initialItems, ...extraItems.filter((item) => !initialIds.has(item.id))];
    const effectiveTotal = Math.max(total, initialTotal);
    const effectiveHasMore = page === 1 ? initialHasMore : hasMore && visibleItems.length < effectiveTotal;

    async function fetchPage(targetPage: number) {
        const response = await fetch(
            `/api/v1/churches/${churchId}/schedules/my-assignments?page=${targetPage}&pageSize=${HOME_ASSIGNMENTS_LIMIT}`,
            { headers: { accept: "application/json" } },
        );
        if (!response.ok) return null;
        return (await response.json()) as {
            data: HomeAssignmentCardItem[];
            pagination: { total: number; page: number; pageSize: number };
        };
    }

    async function refreshLoadedPages() {
        if (page <= 1) return;
        const pages = Array.from({ length: page - 1 }, (_, index) => index + 2);
        try {
            const payloads = await Promise.all(pages.map(fetchPage));
            const valid = payloads.filter((p): p is NonNullable<typeof p> => p !== null);
            if (valid.length === 0) return;
            const seen = new Set(initialItems.map((item) => item.id));
            const merged: HomeAssignmentCardItem[] = [];
            for (const payload of valid) {
                for (const item of payload.data) {
                    if (!seen.has(item.id)) {
                        seen.add(item.id);
                        merged.push(item);
                    }
                }
            }
            const last = valid.at(-1)!;
            setExtraItems(merged);
            setTotal(last.pagination.total);
            setHasMore(last.pagination.page * last.pagination.pageSize < last.pagination.total && last.data.length > 0);
        } catch {
            // Keep existing items if background refresh fails
        }
    }

    async function loadMore() {
        if (loadingMore) return;
        const nextPage = page + 1;
        setLoadingMore(true);
        try {
            const payload = await fetchPage(nextPage);
            if (!payload) {
                toast.error(t("loadMoreError"));
                return;
            }
            setExtraItems((prev) => {
                const seen = new Set([...initialIds, ...prev.map((item) => item.id)]);
                const fresh = payload.data.filter((item) => !seen.has(item.id));
                return [...prev, ...fresh];
            });
            setPage(nextPage);
            setTotal(payload.pagination.total);
            setHasMore(nextPage * payload.pagination.pageSize < payload.pagination.total && payload.data.length > 0);
        } catch {
            toast.error(t("loadMoreError"));
        } finally {
            setLoadingMore(false);
        }
    }

    return (
        <section aria-labelledby="upcoming-assignments" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <h2 id="upcoming-assignments" className="type-heading">
                        {t("upcomingAssignmentsTitle")}
                    </h2>
                    {pendingCount > 0 && <Badge>{t("needsResponseCount", { count: pendingCount })}</Badge>}
                </div>
                <Link href={`/${churchSlug}/schedules`} prefetch={false} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    {t("viewAllSchedules")}
                </Link>
            </div>

            {visibleItems.length === 0 ? (
                <div className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground shadow-xs">{t("noUpcomingAssignments")}</div>
            ) : (
                <>
                    <ul className="space-y-3">
                        {visibleItems.map((assignment) => {
                            const softened = assignment.status === "declined" || assignment.service.status === "cancelled";
                            return (
                                <li
                                    key={assignment.id}
                                    className={cn(
                                        "flex flex-wrap items-start justify-between gap-4 rounded-2xl bg-card p-5 text-card-foreground shadow-xs",
                                        assignment.needsResponse ? "border border-l-4 border-l-primary ring-1 ring-primary/20" : "border",
                                        softened && "opacity-75",
                                    )}>
                                    <div className="flex min-w-0 items-start gap-3">
                                        <MinistryTile icon={assignment.ministry.icon} color={assignment.ministry.color} size="sm" />
                                        <div className="min-w-0 space-y-1 break-words">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Link
                                                    href={`/${churchSlug}/schedules/${assignment.service.id}/${assignment.ministry.ministryId}`}
                                                    prefetch={false}
                                                    className="font-semibold underline-offset-4 hover:underline">
                                                    {assignment.service.name}
                                                </Link>
                                                <UrgencyPill badge={assignment.urgencyBadge} />
                                                {assignment.needsResponse && <Badge>{schedules("needsResponse")}</Badge>}
                                                {assignment.status === "pending" && !assignment.needsResponse && (
                                                    <Badge variant="outline">{schedules("assignmentPending")}</Badge>
                                                )}
                                                {assignment.status === "confirmed" && (
                                                    <Badge variant="secondary">{schedules("assignmentConfirmed")}</Badge>
                                                )}
                                                {assignment.status === "declined" && (
                                                    <Badge variant="destructive">{schedules("assignmentDeclined")}</Badge>
                                                )}
                                                {assignment.service.status === "cancelled" && (
                                                    <Badge variant="outline">{services("cancelled")}</Badge>
                                                )}
                                                {assignment.service.timeStatus === "pending" && (
                                                    <Badge variant="outline">{services("timePending")}</Badge>
                                                )}
                                            </div>
                                            <p className="text-sm text-muted-foreground">
                                                {format.dateTime(new Date(`${assignment.service.localDate}T00:00:00Z`), {
                                                    dateStyle: "long",
                                                    timeZone: "UTC",
                                                })}
                                                {" · "}
                                                {formatServiceHours(format, services, assignment.service)}
                                            </p>
                                            <p className="text-sm text-muted-foreground">
                                                {assignment.ministry.name}
                                                {assignment.positionName ? ` · ${assignment.positionName}` : ""}
                                            </p>
                                            <MyConflictList conflicts={assignment.conflicts} />
                                            {assignment.confirmationDeadline && (
                                                <p className="text-sm text-muted-foreground">
                                                    {schedules("confirmBy", {
                                                        date: format.dateTime(new Date(`${assignment.confirmationDeadline}T00:00:00Z`), {
                                                            dateStyle: "long",
                                                            timeZone: "UTC",
                                                        }),
                                                    })}
                                                </p>
                                            )}
                                            {assignment.swapBlocker === "serviceTimePending" && (
                                                <p className="text-xs text-muted-foreground">{swaps("homeBlockedTimePending")}</p>
                                            )}
                                            {assignment.swapBlocker === "serviceStarted" && (
                                                <p className="text-xs text-muted-foreground">{swaps("homeBlockedServiceStarted")}</p>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        {assignment.pendingSwap ? (
                                            <Link
                                                href={`/${churchSlug}/swaps?request=${assignment.pendingSwap.id}`}
                                                prefetch={false}
                                                className={buttonVariants({ variant: "secondary", size: "sm" })}>
                                                {assignment.pendingSwap.kind === "swap"
                                                    ? swaps("swapPendingBadge")
                                                    : swaps("handoverPendingBadge")}
                                            </Link>
                                        ) : (
                                            assignment.canInitiateSwap && (
                                                <>
                                                    <Link
                                                        href={`/${churchSlug}/swaps?new=1&assignmentId=${assignment.id}&kind=swap`}
                                                        prefetch={false}
                                                        className={buttonVariants({ variant: "outline", size: "sm" })}>
                                                        <ArrowLeftRightIcon className="mr-1.5 size-3.5" aria-hidden="true" />
                                                        {swaps("swapAction")}
                                                    </Link>
                                                    <Link
                                                        href={`/${churchSlug}/swaps?new=1&assignmentId=${assignment.id}&kind=handover`}
                                                        prefetch={false}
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
                                            onResponded={refreshLoadedPages}
                                        />
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                    {effectiveHasMore && (
                        <div className="flex justify-center pt-1">
                            <Button type="button" variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
                                {loadingMore ? t("loadingMoreAssignments") : t("loadMoreAssignments")}
                            </Button>
                        </div>
                    )}
                </>
            )}
        </section>
    );
}
