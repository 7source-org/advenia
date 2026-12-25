import { Temporal } from "@js-temporal/polyfill";
import type { ChurchContext } from "@/features/churches/service";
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
import { loadMinistryAttention } from "./ministry-attention";
import { SERVICE_CHRONOLOGICAL_ORDER, toHomeMinistryHeader, upcomingOrInProgressServiceWhere } from "./summaries";
import {
    type ChurchHome,
    type HomeChurchAttention,
    type HomeMinistryAttention,
    type HomeNextService,
    HOME_ASSIGNMENTS_LIMIT,
    HOME_CHURCH_ATTENTION_LIMIT,
    HOME_OPERATIONAL_DAYS,
    HOME_SWAPS_LIMIT,
} from "./schemas";

// Unified Church Home service: single source of truth shared by `/<church>` and `GET /api/v1/churches/{id}/home`. One
// preparation, which writes, and then one function per section: the page shows each as it is ready, the API all together.

/** Which sections of Home the reader has. One that is not theirs is `null` in the answer and is never read. */
export function homeSectionsOf(context: ChurchContext) {
    const { active } = context.church;
    return {
        personal: active && context.link !== null,
        churchAttention: active && can(context, "church:administer"),
        ministryAttention: active && can(context, "church:home-operations"),
    };
}

/** What every section is read from. Only `prepareChurchHome` makes one, so no section is read before Home's own writes. */
export type PreparedHome = { context: ChurchContext; now: Date; today: Temporal.PlainDate; through: Temporal.PlainDate };

/**
 * The step before any section: checks the access, creates the Services of the next four weeks, corrects outdated hours and
 * expires the Swaps whose Service has started.
 */
export async function prepareChurchHome(context: ChurchContext): Promise<PreparedHome> {
    authorize(context, "church:view");

    const now = new Date();
    // Active Churches materialize the 28-day window [today, today + 27 days] (system-generated audit, actor null) and
    // reconcile outdated Service hours regardless of viewer role; deactivated Churches remain strictly read-only.
    const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(context.church.timeZone).toPlainDate();
    const through = today.add({ days: HOME_OPERATIONAL_DAYS - 1 });
    if (context.church.active) {
        await materializeServiceRange(context.church.id, { from: today, through }, { auditUserId: null });
        await reconcileServiceHoursIfOutdated(context.church.id, {
            pausedAt: null,
            ...upcomingOrInProgressServiceWhere(now),
        });
        if (context.link) {
            await expireStartedSwaps(now, context.church.id);
        }
    }
    return { context, now, today, through };
}

/** The reader's own Consent question, Assignments and Swaps. */
export async function readPersonalSection({ context, now }: PreparedHome): Promise<ChurchHome["personal"]> {
    if (!homeSectionsOf(context).personal) return null;
    const noSwaps = { items: [], total: 0, hasMore: false };
    const [consentPrompt, assignments, swaps] = await Promise.all([
        // Own Consent prompt is strictly session-only; suppress for API keys
        context.actor.via === "session" ? getOwnConsentPrompt(context) : null,
        can(context, "church:schedules")
            ? listMyAssignments(context, { page: 1, pageSize: HOME_ASSIGNMENTS_LIMIT }, { now, skipSideEffects: true })
            : { data: [], pendingCount: 0, pagination: { page: 1, pageSize: HOME_ASSIGNMENTS_LIMIT, total: 0 } },
        can(context, "church:swaps")
            ? listHomePendingSwaps(context, now, HOME_SWAPS_LIMIT)
            : { receivedSwaps: noSwaps, sentSwaps: noSwaps },
    ]);
    return {
        consentPrompt,
        receivedSwaps: swaps.receivedSwaps,
        assignments: {
            items: assignments.data,
            total: assignments.pagination.total,
            pendingCount: assignments.pendingCount,
            hasMore: assignments.pagination.total > assignments.data.length,
        },
        sentSwaps: swaps.sentSwaps,
    };
}

/** The next Service of the Church, or the one in progress, with its Published Schedules. */
export async function readNextService({ context, now }: PreparedHome): Promise<HomeNextService | null> {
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

/** What the Church's administrators have to see to. */
export async function readChurchAttention({ context, now }: PreparedHome): Promise<HomeChurchAttention | null> {
    if (!homeSectionsOf(context).churchAttention) return null;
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

    const [published, timePendingRows, timePendingTotal, leaderlessRows, leaderlessTotal, consentPendingCount, whatsApp] =
        await Promise.all([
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
            db.church.findFirst({
                where: { id: context.church.id, ...notDeleted, whatsappProvider: "evolution" },
                select: { whatsappIncidentAt: true },
            }),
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
        whatsAppDisconnectedSince: whatsApp?.whatsappIncidentAt ?? null,
    };
}

/** What the Ministries the reader leads, or all of them for an administrator, need in the next four weeks. */
export async function readMinistryAttention({ context, ...period }: PreparedHome): Promise<HomeMinistryAttention[] | null> {
    return homeSectionsOf(context).ministryAttention ? loadMinistryAttention(context, period) : null;
}

/** Home whole, in one answer: the API and the assistant. The page reads the same sections one by one. */
export async function getChurchHome(context: ChurchContext): Promise<ChurchHome> {
    const home = await prepareChurchHome(context);
    const [personal, nextService, churchAttention, ministryAttention] = await Promise.all([
        readPersonalSection(home),
        readNextService(home),
        readChurchAttention(home),
        readMinistryAttention(home),
    ]);
    return { personal, nextService, churchAttention, ministryAttention };
}
