import { Temporal } from "@js-temporal/polyfill";
import type { ChurchContext } from "@/features/churches/service";
import { ministryColorSchema, ministryIconSchema } from "@/features/ministries/schemas";
import { schedulePeople } from "@/features/persons/service";
import { getOwnConsentPrompt, noticePublished } from "@/features/privacy/service";
import { publishedPositionsSchema } from "@/features/schedules/schemas";
import { listMyAssignments } from "@/features/schedules/service";
import {
    materializeServiceRange,
    reconcileServiceHoursIfOutdated,
    serviceSummarySelect,
    toServiceSummary,
} from "@/features/services/service";
import { expireStartedSwaps, listHomePendingSwaps } from "@/features/swaps/service";
import { authorize } from "@/lib/auth/authorize";
import { can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import {
    type ChurchHome,
    type HomeChurchAttention,
    type HomeMinistryHeader,
    type HomeNextService,
    HOME_ASSIGNMENTS_LIMIT,
    HOME_CHURCH_ATTENTION_LIMIT,
    HOME_OPERATIONAL_DAYS,
    HOME_SWAPS_LIMIT,
} from "./schemas";

// Unified Church Home service: single source of truth shared by `/<church>` and `GET /api/v1/churches/{id}/home`.

const SERVICE_CHRONOLOGICAL_ORDER = [{ localDate: "asc" }, { startTime: "asc" }, { name: "asc" }, { id: "asc" }] as const;

/**
 * Resolved Services not yet ended (`startsAt != null && endsAt > now`) or `timePending` Services still inside their
 * review window (`startReviewUntil > now`, or resolved future start with pending end `endsAt == null && startsAt > now`).
 */
const upcomingOrInProgressServiceWhere = (now: Date) => ({
    OR: [{ startsAt: { not: null }, endsAt: { gt: now } }, { startReviewUntil: { gt: now } }, { endsAt: null, startsAt: { gt: now } }],
});

function toHomeMinistryHeader(row: { id: string; name: string; icon: string; color: string }): HomeMinistryHeader {
    return {
        id: row.id,
        name: row.name,
        icon: ministryIconSchema.parse(row.icon),
        color: ministryColorSchema.parse(row.color),
    };
}

async function loadNextService(context: ChurchContext, now: Date): Promise<HomeNextService | null> {
    return db.$transaction(
        async (tx) => {
            const candidate = await tx.service.findFirst({
                where: {
                    churchId: context.church.id,
                    ...notDeleted,
                    pausedAt: null,
                    cancelledAt: null,
                    ...upcomingOrInProgressServiceWhere(now),
                },
                select: serviceSummarySelect,
                orderBy: [...SERVICE_CHRONOLOGICAL_ORDER],
            });
            if (!candidate) return null;

            const publishedSchedules = await tx.schedule.findMany({
                where: {
                    serviceId: candidate.id,
                    status: "published",
                    ...notDeleted,
                    ministry: notDeleted,
                },
                select: {
                    id: true,
                    publishedAt: true,
                    publishedPositions: true,
                    updatedAt: true,
                    ministry: {
                        select: {
                            id: true,
                            name: true,
                            icon: true,
                            color: true,
                            leaders: {
                                where: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } },
                                select: { id: true },
                                take: 1,
                            },
                        },
                    },
                    assignments: {
                        where: { ...notDeleted, status: { in: ["pending", "confirmed"] } },
                        select: {
                            id: true,
                            positionId: true,
                            status: true,
                            link: { select: { personId: true } },
                        },
                        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                    },
                },
                orderBy: [{ ministry: { nameKey: "asc" } }, { ministryId: "asc" }],
            });

            const activeSchedules = publishedSchedules.filter((schedule) => schedule.assignments.length > 0);
            if (!activeSchedules.length) {
                return { service: toServiceSummary(candidate, now), ministries: [] };
            }

            const managedPersonIds = new Set<string>();
            const unmanagedPersonIds = new Set<string>();
            const withStanding = activeSchedules.map((schedule) => {
                const manages =
                    context.church.active &&
                    can(
                        { ministryRoles: ministryRolesOf(context.churchRoles, schedule.ministry.leaders.length > 0) },
                        "ministry:manage-schedules",
                    );
                for (const assignment of schedule.assignments) {
                    if (!assignment.link) continue;
                    (manages ? managedPersonIds : unmanagedPersonIds).add(assignment.link.personId);
                }
                return { schedule, manages };
            });

            const managedPeople = managedPersonIds.size
                ? await schedulePeople(tx, context, [...managedPersonIds], { manages: true, includeContacts: false })
                : new Map();
            const unmanagedPeople = unmanagedPersonIds.size
                ? await schedulePeople(tx, context, [...unmanagedPersonIds], { manages: false, includeContacts: false })
                : new Map();

            const ministries = withStanding.map(({ schedule, manages }) => {
                const peopleMap = manages ? managedPeople : unmanagedPeople;
                const communicatedPositions = publishedPositionsSchema.parse(schedule.publishedPositions ?? []);
                const positionMeta = new Map(
                    communicatedPositions.map((position, index) => [position.positionId, { name: position.name, order: index }]),
                );
                const orderedAssignments = schedule.assignments
                    .map((assignment, index) => ({
                        assignment,
                        order: positionMeta.get(assignment.positionId)?.order ?? Number.MAX_SAFE_INTEGER,
                        index,
                    }))
                    .toSorted((a, b) => a.order - b.order || a.index - b.index)
                    .map(({ assignment }) => {
                        const entry = assignment.link ? peopleMap.get(assignment.link.personId) : undefined;
                        return {
                            id: assignment.id,
                            positionName: positionMeta.get(assignment.positionId)?.name ?? null,
                            status: assignment.status as "pending" | "confirmed",
                            person: entry?.person
                                ? {
                                      personId: entry.person.personId,
                                      name: entry.person.name,
                                      photo: entry.person.photo,
                                  }
                                : null,
                            awaitingConsent: entry?.awaitingConsent ?? false,
                        };
                    });

                return {
                    ministry: toHomeMinistryHeader(schedule.ministry),
                    scheduleId: schedule.id,
                    publishedAt: schedule.publishedAt ?? schedule.updatedAt,
                    assignments: orderedAssignments,
                };
            });

            return {
                service: toServiceSummary(candidate, now),
                ministries,
            };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

async function loadChurchAttention(context: ChurchContext, now: Date): Promise<HomeChurchAttention> {
    const timePendingWhere = {
        churchId: context.church.id,
        ...notDeleted,
        pausedAt: null,
        cancelledAt: null,
        AND: [
            { OR: [{ startsAt: null }, { endsAt: null }] },
            { OR: [{ startReviewUntil: { gt: now } }, { endsAt: null, startsAt: { gt: now } }] },
        ],
    };

    const leaderlessWhere = {
        churchId: context.church.id,
        ...notDeleted,
        leaders: { none: { ...notDeleted, link: { active: true } } },
    };

    const [published, timePendingRows, timePendingTotal, leaderlessRows, leaderlessTotal, consentPendingCount] = await Promise.all([
        noticePublished(context),
        db.service.findMany({
            where: timePendingWhere,
            select: serviceSummarySelect,
            orderBy: [...SERVICE_CHRONOLOGICAL_ORDER],
            take: HOME_CHURCH_ATTENTION_LIMIT,
        }),
        db.service.count({ where: timePendingWhere }),
        db.ministry.findMany({
            where: leaderlessWhere,
            select: { id: true, name: true, icon: true, color: true },
            orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            take: HOME_CHURCH_ATTENTION_LIMIT,
        }),
        db.ministry.count({ where: leaderlessWhere }),
        context.church.requireConsent
            ? db.link.count({
                  where: {
                      churchId: context.church.id,
                      active: true,
                      consentState: { in: ["notRequested", "pending"] },
                  },
              })
            : Promise.resolve(null),
    ]);

    const timePendingItems = timePendingRows.map((row) => toServiceSummary(row, now));
    const leaderlessItems = leaderlessRows.map(toHomeMinistryHeader);

    return {
        privacySetupNeeded: !published,
        timePendingServices: {
            items: timePendingItems,
            total: timePendingTotal,
            hasMore: timePendingTotal > timePendingItems.length,
        },
        leaderlessMinistries: {
            items: leaderlessItems,
            total: leaderlessTotal,
            hasMore: leaderlessTotal > leaderlessItems.length,
        },
        consentPendingCount,
    };
}

export async function getChurchHome(context: ChurchContext): Promise<ChurchHome> {
    authorize(context, "church:view");

    const now = new Date();
    // Active Churches materialize the 28-day window [today, today + 27 days] (system-generated audit, actor null) and
    // reconcile outdated Service hours regardless of viewer role; deactivated Churches remain strictly read-only.
    if (context.church.active) {
        const today = Temporal.Now.plainDateISO(context.church.timeZone);
        await materializeServiceRange(
            context.church.id,
            { from: today, through: today.add({ days: HOME_OPERATIONAL_DAYS - 1 }) },
            { auditUserId: null },
        );
        await reconcileServiceHoursIfOutdated(context.church.id, {
            pausedAt: null,
            ...upcomingOrInProgressServiceWhere(now),
        });
        if (context.link) {
            await expireStartedSwaps(now, context.church.id);
        }
    }

    const hasPersonal = context.church.active && context.link !== null;
    const hasChurchAttention = context.church.active && can(context, "church:administer");
    const [personal, nextService, churchAttention] = await Promise.all([
        hasPersonal
            ? Promise.all([
                  // Own Consent prompt is strictly session-only; suppress for API keys
                  context.actor.via === "session" ? getOwnConsentPrompt(context) : Promise.resolve(null),
                  can(context, "church:schedules")
                      ? listMyAssignments(context, { page: 1, pageSize: HOME_ASSIGNMENTS_LIMIT }, { now, skipSideEffects: true })
                      : Promise.resolve({ data: [], pendingCount: 0, pagination: { page: 1, pageSize: HOME_ASSIGNMENTS_LIMIT, total: 0 } }),
                  can(context, "church:swaps")
                      ? listHomePendingSwaps(context, now, HOME_SWAPS_LIMIT)
                      : Promise.resolve({
                            receivedSwaps: { items: [], total: 0, hasMore: false },
                            sentSwaps: { items: [], total: 0, hasMore: false },
                        }),
              ]).then(([consentPrompt, myAssignments, swaps]) => ({
                  consentPrompt,
                  receivedSwaps: swaps.receivedSwaps,
                  assignments: {
                      items: myAssignments.data,
                      total: myAssignments.pagination.total,
                      pendingCount: myAssignments.pendingCount,
                      hasMore: myAssignments.pagination.total > myAssignments.data.length,
                  },
                  sentSwaps: swaps.sentSwaps,
              }))
            : Promise.resolve(null),
        loadNextService(context, now),
        hasChurchAttention ? loadChurchAttention(context, now) : Promise.resolve(null),
    ]);

    return {
        personal,
        nextService,
        churchAttention,
        ministryAttention: null,
    };
}
