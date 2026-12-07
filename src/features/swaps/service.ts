import type { Prisma } from "@prisma/client";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { handoffAcceptedAssignments } from "@/features/notifications/service";
import type { EffectiveIdentity } from "@/features/persons/schemas";
import { effectiveIdentities, lockChurch, photoUrl } from "@/features/persons/service";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { type Conflict, communicatedPositionName } from "@/features/schedules/schemas";
import { lockServicePlanning } from "@/features/services/plan";
import type { Service } from "@/features/services/schemas";
import { reconcileServiceHoursIfOutdated, serviceSelect, toService } from "@/features/services/service";
import { assignmentsHeld, conflictsAt, dateSpan, isLive, unavailabilitiesHolding } from "@/features/unavailability/conflicts";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { MAX_PAGE_SIZE, toPrismaPage } from "@/lib/api/pagination";
import { audit, auditMany } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { emitEvents, type WebhookEvent } from "@/lib/webhooks";
import {
    notifySwapAccepted,
    notifySwapRefused,
    notifySwapRequested,
    notifySwapWithdrawn,
    notifyVoidedSwaps,
    swapNotificationRowSelect,
} from "./notifications";
import { expireStartedSwaps } from "./void";
import {
    SWAP_REASON_MAX_LENGTH,
    type CreateSwapInput,
    type HandoverRecipientOption,
    type ListSwapsQuery,
    type SwapAcceptBlocker,
    type SwapAssignmentSnapshot,
    type SwapList,
    type SwapOptionBlocker,
    type SwapOptions,
    type SwapOptionsQuery,
    type SwapParty,
    type SwapRequest,
    type SwapRequestDetail,
    type SwapRole,
    type SwapTargetOption,
} from "./schemas";

// Business rules of the swaps feature: proposing, inspecting, and managing Swap and Handover requests (GLOSSARY.md).

export { expireStartedSwaps };

type Tx = Prisma.TransactionClient;

const swapNotFound = () => ApiError.notFound("Swap or Handover request not found", "SWAP_NOT_FOUND");
const assignmentNotFound = () => ApiError.notFound("Assignment not found on a published Schedule", "SWAP_ASSIGNMENT_NOT_FOUND");
const notOwnAssignment = () =>
    ApiError.forbidden("You can only propose a Swap or Handover for your own Assignment", "SWAP_NOT_OWN_ASSIGNMENT");
const awaitingConsentError = () =>
    ApiError.forbidden("Consent is required before participating in Swaps and Handovers", "SWAP_AWAITING_CONSENT");
const recipientIneligible = () =>
    ApiError.conflict("This Person is not eligible to receive this Swap or Handover", "SWAP_RECIPIENT_INELIGIBLE");
const requesterIneligible = () =>
    ApiError.conflict("The requester is no longer eligible for this Swap or Handover", "SWAP_REQUESTER_INELIGIBLE");
const assignmentIneligible = () =>
    ApiError.conflict("This Assignment is not eligible for a Swap or Handover", "SWAP_ASSIGNMENT_INELIGIBLE");
const serviceUnavailable = () =>
    ApiError.conflict("This Service has started, was cancelled, or is no longer open for Swaps and Handovers", "SWAP_SERVICE_UNAVAILABLE");
const serviceTimePending = () =>
    ApiError.conflict("Swaps and Handovers are suspended while this Service's hours are under review", "SWAP_SERVICE_TIME_PENDING");
const alreadyPending = () => ApiError.conflict("This Assignment already has a Pending Swap or Handover request", "SWAP_ALREADY_PENDING");
const collisionError = () =>
    ApiError.conflict(
        "This Swap or Handover would leave someone occupying the same Position twice or trades the exact same Position",
        "SWAP_COLLISION",
    );
const publicationChanged = () =>
    ApiError.conflict("This Schedule has a new publication. Refresh it before proposing", "SCHEDULE_PUBLICATION_CHANGED");
const churchInactive = () => ApiError.conflict("This Church is inactive: Swaps and Handovers cannot be changed", "SWAP_CHURCH_INACTIVE");
const swapNotPending = () => ApiError.conflict("This Swap or Handover request has already been resolved", "SWAP_NOT_PENDING");
const notRecipient = () => ApiError.forbidden("Only the recipient can accept or refuse this request", "SWAP_NOT_RECIPIENT");
const notRequester = () => ApiError.forbidden("Only the requester can withdraw this request", "SWAP_NOT_REQUESTER");

const assignmentSnapshotSelect = {
    id: true,
    scheduleId: true,
    positionId: true,
    status: true,
    declinedPositionName: true,
    schedule: {
        select: {
            id: true,
            ministryId: true,
            publishedPositions: true,
            publishedAt: true,
            service: { select: serviceSelect },
        },
    },
} satisfies Prisma.AssignmentSelect;

const swapRequestSelect = {
    id: true,
    churchId: true,
    ministryId: true,
    kind: true,
    status: true,
    voidReason: true,
    requesterLinkId: true,
    recipientLinkId: true,
    requesterAssignmentId: true,
    targetAssignmentId: true,
    resultRequesterAssignmentId: true,
    resultRecipientAssignmentId: true,
    reason: true,
    resolvedAt: true,
    createdAt: true,
    updatedAt: true,
    ministry: { select: { id: true, name: true } },
    requesterLink: { select: { id: true, personId: true, consentState: true } },
    recipientLink: { select: { id: true, personId: true, consentState: true } },
    requesterAssignment: { select: assignmentSnapshotSelect },
    targetAssignment: { select: assignmentSnapshotSelect },
} satisfies Prisma.SwapRequestSelect;

const swapWriteAssignmentSelect = {
    ...assignmentSnapshotSelect,
    schedule: {
        select: {
            ...assignmentSnapshotSelect.schedule.select,
            ministry: { select: { name: true } },
        },
    },
} satisfies Prisma.AssignmentSelect;

const swapWriteSelect = {
    ...swapRequestSelect,
    requesterLink: swapNotificationRowSelect.requesterLink,
    recipientLink: swapNotificationRowSelect.recipientLink,
    requesterAssignment: { select: swapWriteAssignmentSelect },
    targetAssignment: { select: swapWriteAssignmentSelect },
} satisfies Prisma.SwapRequestSelect;

type SwapRequestRow = Prisma.SwapRequestGetPayload<{ select: typeof swapRequestSelect }>;
type AssignmentSnapshotRow = Prisma.AssignmentGetPayload<{ select: typeof assignmentSnapshotSelect }>;

function serviceSummary({ id, name, localDate, startTime, endTime, endsNextDay, timeZone, status, timeStatus, hasStarted }: Service) {
    return { id, name, localDate, startTime, endTime, endsNextDay, timeZone, status, timeStatus, hasStarted };
}

function positionNameOf(row: Pick<AssignmentSnapshotRow, "positionId" | "declinedPositionName" | "schedule">): string | null {
    if (row.schedule.publishedPositions !== null) {
        return communicatedPositionName(row.schedule.publishedPositions, row.positionId);
    }
    return row.declinedPositionName;
}

function toAssignmentSnapshot(row: AssignmentSnapshotRow): SwapAssignmentSnapshot {
    const service = toService(row.schedule.service);
    return {
        id: row.id,
        scheduleId: row.scheduleId,
        positionId: row.positionId,
        positionName: positionNameOf(row),
        status: row.status,
        service: serviceSummary(service),
    };
}

function toParty(churchId: string, personId: string | null | undefined, identities: Map<string, EffectiveIdentity>): SwapParty | null {
    if (!personId) return null;
    const identity = identities.get(personId);
    if (!identity) return null;
    return {
        personId: identity.personId,
        name: identity.name,
        photo: photoUrl(churchId, identity),
    };
}

function roleOf(row: Pick<SwapRequestRow, "requesterLinkId" | "recipientLinkId">, viewerLinkId: string | null): SwapRole | null {
    if (!viewerLinkId) return null;
    if (row.requesterLinkId === viewerLinkId) return "requester";
    if (row.recipientLinkId === viewerLinkId) return "recipient";
    return null;
}

function acceptBlockerOf(row: SwapRequestRow, churchActive: boolean, now: Date): SwapAcceptBlocker | null {
    if (row.status !== "pending") return null;
    if (!churchActive) return "churchInactive";
    const services = [
        toService(row.requesterAssignment.schedule.service),
        ...(row.targetAssignment ? [toService(row.targetAssignment.schedule.service)] : []),
    ];
    if (services.some((s) => s.timeStatus !== "resolved" || s.startsAt === null)) return "serviceTimePending";
    if (services.some((s) => s.startsAt!.getTime() <= now.getTime())) return "serviceStarted";
    return null;
}

async function ledMinistryIdsOf(tx: Tx | typeof db, linkId: string | null): Promise<Set<string>> {
    if (!linkId) return new Set();
    const rows = await tx.ministryLeader.findMany({
        where: { linkId, ...notDeleted, ministry: notDeleted },
        select: { ministryId: true },
    });
    return new Set(rows.map((row) => row.ministryId));
}

function swapVisibilityOf(
    context: Pick<ChurchContext, "churchRoles" | "link">,
    row: Pick<SwapRequestRow, "ministryId" | "requesterLinkId" | "recipientLinkId">,
    ledIds: ReadonlySet<string>,
) {
    const viewerLinkId = context.link?.id ?? null;
    const role = roleOf(row, viewerLinkId);
    const ministrySubject = { ministryRoles: ministryRolesOf(context.churchRoles, ledIds.has(row.ministryId)) };
    const canOversee = can(ministrySubject, "ministry:read-swaps");
    const canSeeAwaitingNames = can(ministrySubject, "ministry:read-swaps-reasons");
    const canSeeReason = role !== null || canSeeAwaitingNames;
    return { viewerLinkId, role, canRead: role !== null || canOversee, canSeeReason, canSeeAwaitingNames };
}

function partyVisibility(
    link: { id: string; personId: string; consentState: string } | null,
    requireConsent: boolean,
    viewerLinkId: string | null,
    canSeeAwaitingNames: boolean,
) {
    if (!link) return { awaitingConsent: false, canSeeName: false };
    const awaitingConsent = isAwaitingConsent(requireConsent, link.consentState);
    const canSeeName = !awaitingConsent || canSeeAwaitingNames || (viewerLinkId !== null && link.id === viewerLinkId);
    return { awaitingConsent, canSeeName };
}

function toSwapRequest(
    row: SwapRequestRow,
    context: Pick<ChurchContext, "church" | "churchRoles" | "link">,
    ledIds: ReadonlySet<string>,
    identities: Map<string, EffectiveIdentity>,
    now = new Date(),
): SwapRequest {
    const { church } = context;
    const { viewerLinkId, role, canSeeReason, canSeeAwaitingNames } = swapVisibilityOf(context, row, ledIds);
    const acceptBlocker = acceptBlockerOf(row, church.active, now);
    const pendingInActiveChurch = row.status === "pending" && church.active;
    const reqVis = partyVisibility(row.requesterLink, church.requireConsent, viewerLinkId, canSeeAwaitingNames);
    const recVis = partyVisibility(row.recipientLink, church.requireConsent, viewerLinkId, canSeeAwaitingNames);
    return {
        id: row.id,
        kind: row.kind,
        status: row.status,
        voidReason: row.voidReason,
        ministry: { ministryId: row.ministry.id, name: row.ministry.name },
        requester: reqVis.canSeeName ? toParty(church.id, row.requesterLink?.personId, identities) : null,
        recipient: recVis.canSeeName ? toParty(church.id, row.recipientLink?.personId, identities) : null,
        requesterAwaitingConsent: reqVis.awaitingConsent,
        recipientAwaitingConsent: recVis.awaitingConsent,
        requesterAssignment: toAssignmentSnapshot(row.requesterAssignment),
        targetAssignment: row.targetAssignment ? toAssignmentSnapshot(row.targetAssignment) : null,
        resultRequesterAssignmentId: row.resultRequesterAssignmentId,
        resultRecipientAssignmentId: row.resultRecipientAssignmentId,
        ...(canSeeReason ? { reason: row.reason } : {}),
        role,
        canAccept: pendingInActiveChurch && role === "recipient" && acceptBlocker === null,
        canRefuse: pendingInActiveChurch && role === "recipient",
        canWithdraw: pendingInActiveChurch && role === "requester",
        acceptBlocker,
        createdAt: row.createdAt,
        resolvedAt: row.resolvedAt,
        updatedAt: row.updatedAt,
    };
}

function statusFilterWhere(status: ListSwapsQuery["status"]): Prisma.SwapRequestWhereInput {
    if (status === "all") return {};
    if (status === "history") return { status: { not: "pending" } };
    return { status };
}

function assignmentBlocker(
    status: string,
    service: Pick<Service, "status" | "timeStatus" | "startsAt">,
    hasPendingSwap: boolean,
    now: Date,
): SwapOptionBlocker | null {
    if (status === "declined") return "assignmentDeclined";
    if (service.status === "cancelled") return "serviceCancelled";
    if (service.timeStatus !== "resolved" || service.startsAt === null) return "serviceTimePending";
    if (service.startsAt.getTime() <= now.getTime()) return "serviceStarted";
    if (hasPendingSwap) return "alreadyPending";
    return null;
}

function assertServiceOpenForSwap(service: Pick<Service, "status" | "timeStatus" | "startsAt">, now: Date) {
    if (service.status === "cancelled") throw serviceUnavailable();
    if (service.timeStatus !== "resolved" || service.startsAt === null) throw serviceTimePending();
    if (service.startsAt.getTime() <= now.getTime()) throw serviceUnavailable();
}

function normalizeReason(raw: string | null | undefined): string | null {
    if (raw === null || raw === undefined) return null;
    const trimmed = raw.trim();
    if (trimmed.length > SWAP_REASON_MAX_LENGTH) {
        throw ApiError.badRequest(`Reason must be at most ${SWAP_REASON_MAX_LENGTH} characters`, "SWAP_REASON_TOO_LONG");
    }
    return trimmed.length > 0 ? trimmed : null;
}

async function resolveSwapIdentities(
    tx: Tx | typeof db,
    rows: readonly SwapRequestRow[],
    context: Pick<ChurchContext, "church" | "churchRoles" | "link">,
    ledIds: ReadonlySet<string>,
) {
    const personIds = [
        ...new Set(
            rows.flatMap((row) => {
                const { viewerLinkId, canSeeAwaitingNames } = swapVisibilityOf(context, row, ledIds);
                const reqVis = partyVisibility(row.requesterLink, context.church.requireConsent, viewerLinkId, canSeeAwaitingNames);
                const recVis = partyVisibility(row.recipientLink, context.church.requireConsent, viewerLinkId, canSeeAwaitingNames);
                return [
                    ...(reqVis.canSeeName && row.requesterLink ? [row.requesterLink.personId] : []),
                    ...(recVis.canSeeName && row.recipientLink ? [row.recipientLink.personId] : []),
                ];
            }),
        ),
    ];
    return personIds.length ? effectiveIdentities(personIds, tx) : new Map<string, EffectiveIdentity>();
}

/**
 * The viewer's own incoming Conflicts for one or more Services, keyed by Service id: their Unavailabilities holding in
 * this Church plus their other published Assignments overlapping the Service, excluding `exceptAssignmentId` (the
 * outgoing Assignment they are giving away in a Swap). Never includes another Ministry's Draft.
 */
async function ownIncomingConflicts(
    tx: Tx,
    churchId: string,
    linkId: string,
    services: readonly Service[],
    now: Date,
    exceptAssignmentId?: string,
): Promise<Map<string, Conflict[]>> {
    const result = new Map<string, Conflict[]>();
    const live = services.filter((service) => isLive(service, now));
    if (!live.length) return result;
    const unique = [...new Map(live.map((service) => [service.id, service])).values()];
    const { from, to } = dateSpan(unique);
    const holding = await unavailabilitiesHolding(tx, { churchId, linkIds: [linkId], from });
    const held = await assignmentsHeld(tx, { churchId, linkIds: [linkId], from, to, publishedOnly: true });
    const of = { holding: holding.get(linkId)?.unavailabilities ?? [], held: held.get(linkId) ?? [] };
    for (const service of unique) {
        result.set(service.id, conflictsAt(of, service, now, exceptAssignmentId));
    }
    return result;
}

const occupancyKey = (linkId: string, scheduleId: string, positionId: string) => `${linkId}:${scheduleId}:${positionId}`;

function assertAcceptedAssignmentEligible(
    assignment: Prisma.AssignmentGetPayload<{ select: typeof acceptAssignmentSelect }>,
    expectedLinkId: string,
    now: Date,
) {
    if (
        assignment.deletedAt !== null ||
        (assignment.status !== "pending" && assignment.status !== "confirmed") ||
        assignment.linkId !== expectedLinkId ||
        assignment.schedule.deletedAt !== null ||
        assignment.schedule.status !== "published" ||
        assignment.schedule.service.deletedAt !== null ||
        assignment.schedule.service.pausedAt !== null
    ) {
        throw assignmentIneligible();
    }
    assertServiceOpenForSwap(toService(assignment.schedule.service), now);
}

/**
 * Ministries the caller may oversee in `/<church>/swaps` (for the scope switch and Ministry filter):
 * - Church administrators and Instance administrator: all active Ministries of the Church plus any logically deleted
 *   Ministry that still has historical SwapRequests.
 * - Ministry leaders: the active Ministries they lead.
 * - Everyone else: empty list.
 */
export async function listSwapsOversightMinistries(context: ChurchContext): Promise<{ id: string; name: string }[]> {
    authorize(context, "church:swaps");
    if (can(context, "church:swaps-all")) {
        // adr-0004: allow-deleted — include logically deleted Ministries that still have historical SwapRequests.
        return db.ministry.findMany({
            where: {
                churchId: context.church.id,
                OR: [{ deletedAt: null }, { swapRequests: { some: { churchId: context.church.id } } }],
            },
            select: { id: true, name: true },
            orderBy: [{ nameKey: "asc" }, { id: "asc" }],
        });
    }
    if (!can(context, "church:swaps-oversight") || !context.link) return [];
    const rows = await db.ministryLeader.findMany({
        where: { linkId: context.link.id, ...notDeleted, ministry: { churchId: context.church.id, ...notDeleted } },
        select: { ministry: { select: { id: true, name: true, nameKey: true } } },
        orderBy: [{ ministry: { nameKey: "asc" } }, { ministryId: "asc" }],
    });
    return rows.map(({ ministry }) => ({ id: ministry.id, name: ministry.name }));
}

/**
 * Lists Swap and Handover requests visible to the caller in this Church (Pending and historical), paginated and
 * filterable by scope (`mine` | `ministry` | `church`), `ministryId` and `status`, along with `pendingReceivedCount`.
 * Omits `reason` for readers without `ministry:read-swaps-reasons` on non-party rows (the Instance administrator).
 */
export async function listSwaps(context: ChurchContext, query: ListSwapsQuery): Promise<SwapList> {
    authorize(context, "church:swaps");
    await expireStartedSwaps(new Date(), context.church.id);

    const linkId = context.link?.id ?? null;
    const ledIds = await ledMinistryIdsOf(db, linkId);

    let scopeWhere: Prisma.SwapRequestWhereInput;
    if (query.scope === "mine") {
        if (!linkId) {
            return { data: [], pendingReceivedCount: 0, pagination: { page: query.page, pageSize: query.pageSize, total: 0 } };
        }
        scopeWhere = {
            churchId: context.church.id,
            OR: [{ requesterLinkId: linkId }, { recipientLinkId: linkId }],
            ...(query.ministryId && { ministryId: query.ministryId }),
        };
    } else if (query.scope === "church") {
        authorize(context, "church:swaps-all");
        scopeWhere = {
            churchId: context.church.id,
            ...(query.ministryId && { ministryId: query.ministryId }),
        };
    } else {
        authorize(context, "church:swaps-oversight");
        if (can(context, "church:swaps-all")) {
            scopeWhere = {
                churchId: context.church.id,
                ...(query.ministryId && { ministryId: query.ministryId }),
            };
        } else {
            if (query.ministryId && !ledIds.has(query.ministryId)) {
                throw ApiError.forbidden("Missing permission for this Ministry");
            }
            scopeWhere = {
                churchId: context.church.id,
                ministryId: query.ministryId ? query.ministryId : { in: [...ledIds] },
            };
        }
    }

    const where: Prisma.SwapRequestWhereInput = {
        ...scopeWhere,
        ...statusFilterWhere(query.status),
    };

    // adr-0004: allow-deleted — SwapRequest history intentionally stays readable even if the referenced Assignment,
    // Schedule, Service or Ministry was later logically deleted.
    const [rows, total, pendingReceivedCount] = await Promise.all([
        db.swapRequest.findMany({
            where,
            select: swapRequestSelect,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...toPrismaPage(query),
        }),
        db.swapRequest.count({ where }),
        linkId
            ? db.swapRequest.count({
                  where: { churchId: context.church.id, recipientLinkId: linkId, status: "pending" },
              })
            : Promise.resolve(0),
    ]);

    const identities = await resolveSwapIdentities(db, rows, context, ledIds);
    return {
        data: rows.map((row) => toSwapRequest(row, context, ledIds, identities)),
        pendingReceivedCount,
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/**
 * Reads a single Swap or Handover request visible to the caller (parties, leaders of that Ministry, Church
 * administrators and Instance administrator). Omits `reason` for the Instance administrator and masks awaiting-Consent
 * names per the Schedule visibility rule.
 */
export async function getSwap(context: ChurchContext, swapId: string): Promise<SwapRequestDetail> {
    authorize(context, "church:swaps");

    // adr-0004: allow-deleted — historical SwapRequests remain readable even after referenced rows are deleted.
    const initial = await db.swapRequest.findFirst({
        where: { id: swapId, churchId: context.church.id },
        select: {
            ministryId: true,
            requesterLinkId: true,
            recipientLinkId: true,
            requesterAssignment: { select: { schedule: { select: { serviceId: true } } } },
            targetAssignment: { select: { schedule: { select: { serviceId: true } } } },
        },
    });
    if (!initial) throw swapNotFound();

    const initialLedIds = await ledMinistryIdsOf(db, context.link?.id ?? null);
    if (!swapVisibilityOf(context, initial, initialLedIds).canRead) throw swapNotFound();

    const serviceIds = [
        initial.requesterAssignment.schedule.serviceId,
        ...(initial.targetAssignment ? [initial.targetAssignment.schedule.serviceId] : []),
    ];
    await reconcileServiceHoursIfOutdated(context.church.id, { id: { in: serviceIds } });

    const now = new Date();
    await expireStartedSwaps(now, context.church.id);
    return db.$transaction(
        async (tx) => {
            // adr-0004: allow-deleted — historical SwapRequests keep their Assignment/Schedule/Service/Ministry snapshots.
            const row = await tx.swapRequest.findFirst({
                where: { id: swapId, churchId: context.church.id },
                select: swapRequestSelect,
            });
            if (!row) throw swapNotFound();

            const ledIds = await ledMinistryIdsOf(tx, context.link?.id ?? null);
            const visibility = swapVisibilityOf(context, row, ledIds);
            if (!visibility.canRead) throw swapNotFound();

            const identities = await resolveSwapIdentities(tx, [row], context, ledIds);
            const detail = toSwapRequest(row, context, ledIds, identities, now);
            if (row.status === "pending" && detail.role === "recipient" && visibility.viewerLinkId) {
                const incomingService = toService(row.requesterAssignment.schedule.service);
                const outgoingId = row.kind === "swap" ? (row.targetAssignmentId ?? undefined) : undefined;
                const conflictsByService = await ownIncomingConflicts(
                    tx,
                    context.church.id,
                    visibility.viewerLinkId,
                    [incomingService],
                    now,
                    outgoingId,
                );
                return { ...detail, conflicts: conflictsByService.get(incomingService.id) ?? [] };
            }
            return detail;
        },
        { isolationLevel: "RepeatableRead" },
    );
}

/**
 * Upcoming published Assignments the signed-in Person may select in the inline Composer (active pending/confirmed
 * Assignments on future, non-cancelled Services without an existing Pending request).
 */
export async function listMyInitiableAssignments(context: ChurchContext) {
    authorize(context, "church:swaps");
    if (!context.link) return [];
    const linkId = context.link.id;
    const actorLink = await db.link.findFirst({
        where: { id: linkId, churchId: context.church.id, active: true },
        select: { consentState: true, person: { select: { userId: true } } },
    });
    if (!actorLink?.person.userId || isAwaitingConsent(context.church.requireConsent, actorLink.consentState)) {
        return [];
    }

    await reconcileServiceHoursIfOutdated(context.church.id, {
        pausedAt: null,
        schedules: {
            some: {
                ...notDeleted,
                status: "published",
                ministry: notDeleted,
                assignments: { some: { linkId, ...notDeleted, status: { in: ["pending", "confirmed"] } } },
            },
        },
    });

    const now = new Date();
    await expireStartedSwaps(now, context.church.id);
    const rows = await db.assignment.findMany({
        where: {
            ...notDeleted,
            linkId,
            status: { in: ["pending", "confirmed"] },
            schedule: {
                ...notDeleted,
                status: "published",
                ministry: notDeleted,
                service: {
                    churchId: context.church.id,
                    ...notDeleted,
                    pausedAt: null,
                    cancelledAt: null,
                    startsAt: { gt: now },
                    endsAt: { not: null },
                },
            },
        },
        select: {
            ...assignmentSnapshotSelect,
            schedule: {
                select: {
                    ...assignmentSnapshotSelect.schedule.select,
                    ministry: { select: { id: true, name: true } },
                },
            },
        },
        orderBy: [
            { schedule: { service: { localDate: "asc" } } },
            { schedule: { service: { startTime: "asc" } } },
            { schedule: { ministry: { nameKey: "asc" } } },
            { id: "asc" },
        ],
        take: MAX_PAGE_SIZE,
    });
    if (!rows.length) return [];

    const assignmentIds = rows.map(({ id }) => id);
    const pending = await db.swapRequest.findMany({
        where: {
            churchId: context.church.id,
            status: "pending",
            OR: [{ requesterAssignmentId: { in: assignmentIds } }, { targetAssignmentId: { in: assignmentIds } }],
        },
        select: { requesterAssignmentId: true, targetAssignmentId: true },
    });
    const busy = new Set(pending.flatMap((p) => [p.requesterAssignmentId, ...(p.targetAssignmentId ? [p.targetAssignmentId] : [])]));

    return rows
        .filter(({ id }) => !busy.has(id))
        .map((row) => ({
            ...toAssignmentSnapshot(row),
            publishedAt: row.schedule.publishedAt!,
            ministry: { ministryId: row.schedule.ministry.id, name: row.schedule.ministry.name },
        }));
}

/**
 * Compact Swap/Handover summary for the Church Home: whether the signed-in Person may initiate Swaps/Handovers
 * (active Church, active Link with Login, not awaiting Consent), how many Pending requests await their answer, and
 * the id of the most recent one so the banner links directly to it.
 */
export async function getHomeSwapSummary(
    context: ChurchContext,
): Promise<{ canInitiate: boolean; pendingReceivedCount: number; firstPendingReceivedId: string | null }> {
    authorize(context, "church:swaps");
    if (!context.link) {
        return { canInitiate: false, pendingReceivedCount: 0, firstPendingReceivedId: null };
    }
    const linkId = context.link.id;
    await expireStartedSwaps(new Date(), context.church.id);

    const [actorLink, pendingReceivedCount, firstPending] = await Promise.all([
        db.link.findFirst({
            where: { id: linkId, churchId: context.church.id, active: true },
            select: { consentState: true, person: { select: { userId: true } } },
        }),
        db.swapRequest.count({
            where: { churchId: context.church.id, recipientLinkId: linkId, status: "pending" },
        }),
        db.swapRequest.findFirst({
            where: { churchId: context.church.id, recipientLinkId: linkId, status: "pending" },
            select: { id: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
    ]);

    const canInitiate = Boolean(
        context.church.active && actorLink?.person.userId && !isAwaitingConsent(context.church.requireConsent, actorLink.consentState),
    );
    return { canInitiate, pendingReceivedCount, firstPendingReceivedId: firstPending?.id ?? null };
}

/**
 * For a published Schedule page, returns whether the signed-in Person may initiate Swaps/Handovers and a map from
 * each legally swappable colleague Assignment id on that Schedule to the viewer's first eligible Assignment id in
 * that Ministry that can legally Swap with it. Never leaks why an ineligible colleague cannot be swapped with.
 */
export async function listSwappableColleagueAssignments(
    context: ChurchContext,
    scheduleId: string,
    ministryId: string,
): Promise<{ canInitiate: boolean; swappableByTargetId: Record<string, string> }> {
    authorize(context, "church:swaps");
    if (!context.church.active || !context.link) {
        return { canInitiate: false, swappableByTargetId: {} };
    }
    const actorLinkId = context.link.id;
    const now = new Date();
    await expireStartedSwaps(now, context.church.id);

    const actorLink = await db.link.findFirst({
        where: { id: actorLinkId, churchId: context.church.id, active: true },
        select: { consentState: true, person: { select: { userId: true } } },
    });
    if (!actorLink?.person.userId || isAwaitingConsent(context.church.requireConsent, actorLink.consentState)) {
        return { canInitiate: false, swappableByTargetId: {} };
    }

    const openServiceWhere: Prisma.ServiceWhereInput = {
        churchId: context.church.id,
        ...notDeleted,
        pausedAt: null,
        cancelledAt: null,
        startsAt: { gt: now },
        endsAt: { not: null },
    };

    const scheduleOpen = await db.schedule.findFirst({
        where: { id: scheduleId, ministryId, status: "published", ...notDeleted, ministry: notDeleted, service: openServiceWhere },
        select: { id: true },
    });
    if (!scheduleOpen) return { canInitiate: true, swappableByTargetId: {} };

    const [myAssignments, colleagueRows, pendingInMinistry] = await Promise.all([
        db.assignment.findMany({
            where: {
                ...notDeleted,
                linkId: actorLinkId,
                status: { in: ["pending", "confirmed"] },
                schedule: { ...notDeleted, status: "published", ministryId, ministry: notDeleted, service: openServiceWhere },
            },
            select: { id: true, scheduleId: true, positionId: true },
            orderBy: [{ schedule: { service: { localDate: "asc" } } }, { schedule: { service: { startTime: "asc" } } }, { id: "asc" }],
        }),
        db.assignment.findMany({
            where: {
                ...notDeleted,
                scheduleId,
                status: { in: ["pending", "confirmed"] },
                linkId: { not: actorLinkId },
                link: { churchId: context.church.id, active: true, person: { userId: { not: null } } },
            },
            select: {
                id: true,
                scheduleId: true,
                positionId: true,
                linkId: true,
                link: { select: { consentState: true } },
            },
        }),
        db.swapRequest.findMany({
            where: { churchId: context.church.id, ministryId, status: "pending" },
            select: { requesterAssignmentId: true, targetAssignmentId: true },
        }),
    ]);

    const busy = new Set(
        pendingInMinistry.flatMap((p) => [p.requesterAssignmentId, ...(p.targetAssignmentId ? [p.targetAssignmentId] : [])]),
    );
    const myEligible = myAssignments.filter((a) => !busy.has(a.id));
    const colleagues = colleagueRows.filter(
        (c) =>
            c.linkId !== null &&
            c.link !== null &&
            !busy.has(c.id) &&
            !isAwaitingConsent(context.church.requireConsent, c.link.consentState),
    );
    if (!myEligible.length || !colleagues.length) {
        return { canInitiate: true, swappableByTargetId: {} };
    }

    const relevantScheduleIds = [...new Set([scheduleId, ...myEligible.map((a) => a.scheduleId)])];
    const relevantLinkIds = [...new Set([actorLinkId, ...colleagues.map((c) => c.linkId!)])];
    const activeOccupancies = await db.assignment.findMany({
        where: {
            ...notDeleted,
            status: { not: "declined" },
            scheduleId: { in: relevantScheduleIds },
            linkId: { in: relevantLinkIds },
        },
        select: { id: true, scheduleId: true, positionId: true, linkId: true },
    });

    const occupied = new Map<string, string[]>();
    for (const row of activeOccupancies) {
        const key = occupancyKey(row.linkId!, row.scheduleId, row.positionId);
        const list = occupied.get(key);
        if (list) list.push(row.id);
        else occupied.set(key, [row.id]);
    }
    const occupiesOtherThan = (linkId: string, sId: string, posId: string, exceptId: string) => {
        const ids = occupied.get(occupancyKey(linkId, sId, posId));
        return Boolean(ids?.some((id) => id !== exceptId));
    };

    const swappableByTargetId: Record<string, string> = {};
    for (const target of colleagues) {
        const match = myEligible.find(
            (mine) =>
                !(mine.scheduleId === target.scheduleId && mine.positionId === target.positionId) &&
                !occupiesOtherThan(actorLinkId, target.scheduleId, target.positionId, mine.id) &&
                !occupiesOtherThan(target.linkId!, mine.scheduleId, mine.positionId, target.id),
        );
        if (match) swappableByTargetId[target.id] = match.id;
    }

    return { canInitiate: true, swappableByTargetId };
}

/**
 * Lists eligible Swap targets and eligible Handover recipients for one of the caller's Assignments, plus any
 * eligibility blocker on the Assignment itself.
 */
export async function getSwapOptions(context: ChurchContext, query: SwapOptionsQuery): Promise<SwapOptions> {
    authorize(context, "church:swaps");
    if (!context.link) throw notOwnAssignment();
    const actorLinkId = context.link.id;

    const initial = await db.assignment.findFirst({
        where: {
            id: query.assignmentId,
            ...notDeleted,
            schedule: {
                ...notDeleted,
                status: "published",
                ministry: notDeleted,
                service: { churchId: context.church.id, ...notDeleted, pausedAt: null },
            },
        },
        select: { id: true, linkId: true, schedule: { select: { ministryId: true } } },
    });
    if (!initial) throw assignmentNotFound();
    if (initial.linkId !== actorLinkId) throw notOwnAssignment();

    await reconcileServiceHoursIfOutdated(context.church.id, {
        pausedAt: null,
        schedules: { some: { ...notDeleted, status: "published", ministryId: initial.schedule.ministryId } },
    });

    const now = new Date();
    await expireStartedSwaps(now, context.church.id);
    return db.$transaction(
        async (tx) => {
            const actorLink = await tx.link.findFirst({
                where: { id: actorLinkId, churchId: context.church.id, active: true },
                select: { id: true, personId: true, consentState: true, person: { select: { userId: true } } },
            });
            if (!actorLink?.person.userId) throw notOwnAssignment();
            if (isAwaitingConsent(context.church.requireConsent, actorLink.consentState)) {
                throw awaitingConsentError();
            }

            const assignment = await tx.assignment.findFirst({
                where: {
                    id: query.assignmentId,
                    ...notDeleted,
                    schedule: {
                        ...notDeleted,
                        status: "published",
                        ministry: notDeleted,
                        service: { churchId: context.church.id, ...notDeleted, pausedAt: null },
                    },
                },
                select: {
                    ...assignmentSnapshotSelect,
                    linkId: true,
                    schedule: {
                        select: {
                            ...assignmentSnapshotSelect.schedule.select,
                            ministry: { select: { id: true, name: true } },
                        },
                    },
                },
            });
            if (!assignment) throw assignmentNotFound();
            if (assignment.linkId !== actorLinkId) throw notOwnAssignment();

            const service = toService(assignment.schedule.service);
            const pending = await tx.swapRequest.findFirst({
                where: {
                    churchId: context.church.id,
                    status: "pending",
                    OR: [{ requesterAssignmentId: assignment.id }, { targetAssignmentId: assignment.id }],
                },
                select: { id: true },
            });

            const assignmentSummary = {
                ...toAssignmentSnapshot(assignment),
                publishedAt: assignment.schedule.publishedAt!,
                ministry: { ministryId: assignment.schedule.ministry.id, name: assignment.schedule.ministry.name },
            };

            const blocker = assignmentBlocker(assignment.status, service, Boolean(pending), now);
            if (blocker !== null) {
                return {
                    assignment: assignmentSummary,
                    blocker,
                    pendingSwapId: pending?.id ?? null,
                    swapTargets: [],
                    handoverRecipients: [],
                };
            }

            const ministryId = assignment.schedule.ministryId;

            const pendingInMinistry = await tx.swapRequest.findMany({
                where: { churchId: context.church.id, ministryId, status: "pending" },
                select: { requesterAssignmentId: true, targetAssignmentId: true },
            });
            const candidateAssignments = await tx.assignment.findMany({
                where: {
                    ...notDeleted,
                    status: { in: ["pending", "confirmed"] },
                    linkId: { not: actorLinkId },
                    link: { churchId: context.church.id, active: true, person: { userId: { not: null } } },
                    schedule: {
                        ...notDeleted,
                        status: "published",
                        ministryId,
                        ministry: notDeleted,
                        service: {
                            churchId: context.church.id,
                            ...notDeleted,
                            pausedAt: null,
                            cancelledAt: null,
                            startsAt: { gt: now },
                            endsAt: { not: null },
                        },
                    },
                },
                select: {
                    ...assignmentSnapshotSelect,
                    linkId: true,
                    link: { select: { id: true, personId: true, consentState: true } },
                },
                orderBy: [{ schedule: { service: { localDate: "asc" } } }, { schedule: { service: { startTime: "asc" } } }, { id: "asc" }],
            });
            const servingRows = await tx.ministryPerson.findMany({
                where: {
                    ministryId,
                    ...notDeleted,
                    linkId: { not: actorLinkId },
                    link: { churchId: context.church.id, active: true, person: { userId: { not: null } } },
                },
                select: { linkId: true, link: { select: { id: true, personId: true, consentState: true } } },
            });

            const busyAssignments = new Set(
                pendingInMinistry.flatMap((p) => [p.requesterAssignmentId, ...(p.targetAssignmentId ? [p.targetAssignmentId] : [])]),
            );

            const preFilteredTargets = candidateAssignments.filter((candidate) => {
                if (!candidate.link || !candidate.linkId) return false;
                if (isAwaitingConsent(context.church.requireConsent, candidate.link.consentState)) return false;
                if (busyAssignments.has(candidate.id)) return false;
                // Same (scheduleId, positionId) is a no-op Swap
                if (candidate.scheduleId === assignment.scheduleId && candidate.positionId === assignment.positionId) return false;
                return true;
            });

            const relevantScheduleIds = [...new Set([assignment.scheduleId, ...preFilteredTargets.map((t) => t.scheduleId)])];
            const activeOccupancies = await tx.assignment.findMany({
                where: {
                    ...notDeleted,
                    status: { not: "declined" },
                    scheduleId: { in: relevantScheduleIds },
                    linkId: { not: null },
                },
                select: { id: true, scheduleId: true, positionId: true, linkId: true },
            });

            const occupied = new Map<string, string[]>();
            for (const row of activeOccupancies) {
                const key = occupancyKey(row.linkId!, row.scheduleId, row.positionId);
                const list = occupied.get(key);
                if (list) list.push(row.id);
                else occupied.set(key, [row.id]);
            }
            const occupiesOtherThan = (linkId: string, scheduleId: string, positionId: string, exceptId?: string) => {
                const ids = occupied.get(occupancyKey(linkId, scheduleId, positionId));
                if (!ids) return false;
                return ids.some((id) => id !== exceptId);
            };

            const eligibleTargets = preFilteredTargets.filter((target) => {
                const targetLinkId = target.linkId!;
                // Requester receives (target.scheduleId, target.positionId)
                if (occupiesOtherThan(actorLinkId, target.scheduleId, target.positionId, assignment.id)) return false;
                // Recipient receives (assignment.scheduleId, assignment.positionId)
                if (occupiesOtherThan(targetLinkId, assignment.scheduleId, assignment.positionId, target.id)) return false;
                return true;
            });

            const eligibleServing = servingRows.filter((serving) => {
                if (isAwaitingConsent(context.church.requireConsent, serving.link.consentState)) return false;
                if (occupiesOtherThan(serving.linkId, assignment.scheduleId, assignment.positionId)) return false;
                return true;
            });

            const personIds = [
                ...new Set([...eligibleTargets.map((t) => t.link!.personId), ...eligibleServing.map((s) => s.link.personId)]),
            ];
            const identities = await effectiveIdentities(personIds, tx);

            const targetServices = eligibleTargets.map((target) => toService(target.schedule.service));
            const targetConflicts = await ownIncomingConflicts(tx, context.church.id, actorLinkId, targetServices, now, assignment.id);

            const swapTargets: SwapTargetOption[] = eligibleTargets.flatMap((target, index) => {
                const party = toParty(context.church.id, target.link!.personId, identities);
                if (!party) return [];
                const targetService = targetServices[index]!;
                return [
                    {
                        assignmentId: target.id,
                        scheduleId: target.scheduleId,
                        publishedAt: target.schedule.publishedAt!,
                        positionId: target.positionId,
                        positionName: positionNameOf(target),
                        status: target.status,
                        person: party,
                        service: serviceSummary(targetService),
                        conflicts: targetConflicts.get(targetService.id) ?? [],
                    },
                ];
            });

            const handoverRecipients: HandoverRecipientOption[] = eligibleServing
                .flatMap((serving) => {
                    const party = toParty(context.church.id, serving.link.personId, identities);
                    return party ? [party] : [];
                })
                .toSorted(
                    (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.personId.localeCompare(b.personId),
                );

            return {
                assignment: assignmentSummary,
                blocker: null,
                pendingSwapId: null,
                swapTargets,
                handoverRecipients,
            };
        },
        { isolationLevel: "RepeatableRead" },
    );
}

/**
 * Proposes a new Swap or Handover request under the Church planning lock.
 */
export async function createSwap(context: ChurchContext, input: CreateSwapInput): Promise<SwapRequestDetail> {
    authorize(context, "church:swaps");
    const reason = normalizeReason(input.reason);
    if (!context.link) throw notOwnAssignment();

    const involvedIds = [input.requesterAssignmentId, ...(input.kind === "swap" ? [input.targetAssignmentId] : [])];
    await reconcileServiceHoursIfOutdated(context.church.id, {
        pausedAt: null,
        schedules: { some: { ...notDeleted, assignments: { some: { id: { in: involvedIds }, ...notDeleted } } } },
    });

    const now = new Date();
    await expireStartedSwaps(now, context.church.id);
    return db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        if (!currentContext.church.active) throw churchInactive();
        if (!currentContext.link) throw notOwnAssignment();

        const actorLinkId = currentContext.link.id;

        const requesterAssignment = await tx.assignment.findFirst({
            where: {
                id: input.requesterAssignmentId,
                ...notDeleted,
                schedule: {
                    ...notDeleted,
                    status: "published",
                    ministry: notDeleted,
                    service: { churchId: currentContext.church.id, ...notDeleted, pausedAt: null },
                },
            },
            select: {
                ...assignmentSnapshotSelect,
                linkId: true,
            },
        });
        if (!requesterAssignment) throw assignmentNotFound();
        if (requesterAssignment.linkId !== actorLinkId) throw notOwnAssignment();

        const actorLink = await tx.link.findFirst({
            where: { id: actorLinkId, churchId: currentContext.church.id, active: true },
            select: { id: true, personId: true, consentState: true, person: { select: { userId: true } } },
        });
        if (!actorLink?.person.userId) throw notOwnAssignment();
        if (isAwaitingConsent(currentContext.church.requireConsent, actorLink.consentState)) {
            throw awaitingConsentError();
        }

        if (requesterAssignment.status !== "pending" && requesterAssignment.status !== "confirmed") {
            throw assignmentIneligible();
        }

        const requesterService = toService(requesterAssignment.schedule.service);
        assertServiceOpenForSwap(requesterService, now);
        if (Date.parse(input.requesterSchedulePublishedAt) !== requesterAssignment.schedule.publishedAt?.getTime()) {
            throw publicationChanged();
        }

        const ministryId = requesterAssignment.schedule.ministryId;

        const existingForRequester = await tx.swapRequest.findFirst({
            where: {
                churchId: currentContext.church.id,
                status: "pending",
                OR: [{ requesterAssignmentId: requesterAssignment.id }, { targetAssignmentId: requesterAssignment.id }],
            },
            select: { id: true },
        });
        if (existingForRequester) throw alreadyPending();

        let recipientLinkId: string;
        let targetAssignmentId: string | null = null;

        if (input.kind === "swap") {
            if (input.targetAssignmentId === requesterAssignment.id) throw collisionError();
            const targetAssignment = await tx.assignment.findFirst({
                where: {
                    id: input.targetAssignmentId,
                    ...notDeleted,
                    schedule: {
                        ...notDeleted,
                        status: "published",
                        ministry: notDeleted,
                        service: { churchId: currentContext.church.id, ...notDeleted, pausedAt: null },
                    },
                },
                select: {
                    ...assignmentSnapshotSelect,
                    linkId: true,
                    link: {
                        select: {
                            id: true,
                            active: true,
                            consentState: true,
                            personId: true,
                            person: { select: { userId: true } },
                        },
                    },
                },
            });
            if (!targetAssignment) throw assignmentNotFound();
            if (targetAssignment.schedule.ministryId !== ministryId) throw assignmentIneligible();
            if (targetAssignment.status !== "pending" && targetAssignment.status !== "confirmed") {
                throw assignmentIneligible();
            }

            const targetService = toService(targetAssignment.schedule.service);
            assertServiceOpenForSwap(targetService, now);
            if (Date.parse(input.targetSchedulePublishedAt) !== targetAssignment.schedule.publishedAt?.getTime()) {
                throw publicationChanged();
            }

            if (
                !targetAssignment.link ||
                !targetAssignment.linkId ||
                targetAssignment.linkId === actorLinkId ||
                !targetAssignment.link.active ||
                !targetAssignment.link.person.userId ||
                isAwaitingConsent(currentContext.church.requireConsent, targetAssignment.link.consentState)
            ) {
                throw recipientIneligible();
            }

            const existingForTarget = await tx.swapRequest.findFirst({
                where: {
                    churchId: currentContext.church.id,
                    status: "pending",
                    OR: [{ requesterAssignmentId: targetAssignment.id }, { targetAssignmentId: targetAssignment.id }],
                },
                select: { id: true },
            });
            if (existingForTarget) throw alreadyPending();

            // Same (scheduleId, positionId) is a no-op Swap
            if (
                requesterAssignment.scheduleId === targetAssignment.scheduleId &&
                requesterAssignment.positionId === targetAssignment.positionId
            ) {
                throw collisionError();
            }

            // Check duplicate occupancy for both parties
            const collisions = await tx.assignment.findMany({
                where: {
                    ...notDeleted,
                    status: { not: "declined" },
                    OR: [
                        {
                            scheduleId: targetAssignment.scheduleId,
                            positionId: targetAssignment.positionId,
                            linkId: actorLinkId,
                            id: { not: requesterAssignment.id },
                        },
                        {
                            scheduleId: requesterAssignment.scheduleId,
                            positionId: requesterAssignment.positionId,
                            linkId: targetAssignment.linkId,
                            id: { not: targetAssignment.id },
                        },
                    ],
                },
                select: { id: true },
                take: 1,
            });
            if (collisions.length > 0) throw collisionError();

            recipientLinkId = targetAssignment.linkId;
            targetAssignmentId = targetAssignment.id;
        } else {
            const recipientLink = await tx.link.findFirst({
                where: { churchId: currentContext.church.id, personId: input.recipientPersonId },
                select: {
                    id: true,
                    active: true,
                    consentState: true,
                    person: { select: { userId: true } },
                    ministryPeople: { where: { ministryId, ...notDeleted }, select: { id: true }, take: 1 },
                },
            });
            if (
                !recipientLink ||
                recipientLink.id === actorLinkId ||
                !recipientLink.active ||
                !recipientLink.person.userId ||
                isAwaitingConsent(currentContext.church.requireConsent, recipientLink.consentState) ||
                recipientLink.ministryPeople.length === 0
            ) {
                throw recipientIneligible();
            }

            const existingOccupancy = await tx.assignment.findFirst({
                where: {
                    ...notDeleted,
                    status: { not: "declined" },
                    scheduleId: requesterAssignment.scheduleId,
                    positionId: requesterAssignment.positionId,
                    linkId: recipientLink.id,
                },
                select: { id: true },
            });
            if (existingOccupancy) throw collisionError();

            recipientLinkId = recipientLink.id;
        }

        const created = await tx.swapRequest.create({
            data: {
                churchId: currentContext.church.id,
                ministryId,
                kind: input.kind,
                status: "pending",
                requesterLinkId: actorLinkId,
                recipientLinkId,
                requesterAssignmentId: requesterAssignment.id,
                targetAssignmentId,
                reason,
            },
            select: swapWriteSelect,
        });

        await notifySwapRequested(tx, currentContext.church, created);

        await audit(
            {
                action: "swap.create",
                entity: "swapRequest",
                entityId: created.id,
                userId: currentContext.actor.userId,
                churchId: currentContext.church.id,
                metadata: {
                    kind: input.kind,
                    ministryId,
                    requesterAssignmentId: requesterAssignment.id,
                    ...(targetAssignmentId && { targetAssignmentId }),
                    hasReason: reason !== null,
                },
            },
            tx,
        );

        const ledIds = await ledMinistryIdsOf(tx, actorLinkId);
        const identities = await resolveSwapIdentities(tx, [created], currentContext, ledIds);
        return toSwapRequest(created, currentContext, ledIds, identities, now);
    });
}

const acceptAssignmentSelect = {
    id: true,
    scheduleId: true,
    positionId: true,
    status: true,
    linkId: true,
    deletedAt: true,
    schedule: {
        select: {
            id: true,
            serviceId: true,
            ministryId: true,
            status: true,
            deletedAt: true,
            updatedAt: true,
            service: { select: { ...serviceSelect, deletedAt: true, pausedAt: true } },
        },
    },
} satisfies Prisma.AssignmentSelect;

/**
 * Recipient accepts a Pending Swap or Handover inside a single locked transaction: re-verifies all invariants,
 * logically deletes the original Assignment(s), creates new Confirmed Assignment(s), bumps Schedule.updatedAt
 * without altering publishedAt, voids competing requests that now collide, audits and emits roster webhooks.
 */
export async function acceptSwap(context: ChurchContext, swapId: string): Promise<SwapRequestDetail> {
    authorize(context, "church:swaps");

    // adr-0004: allow-deleted — verify visibility before reconciling Service hours.
    const preCheck = await db.swapRequest.findFirst({
        where: { id: swapId, churchId: context.church.id },
        select: {
            ministryId: true,
            requesterLinkId: true,
            recipientLinkId: true,
            requesterAssignment: { select: { schedule: { select: { serviceId: true } } } },
            targetAssignment: { select: { schedule: { select: { serviceId: true } } } },
        },
    });
    if (!preCheck) throw swapNotFound();
    const preLedIds = await ledMinistryIdsOf(db, context.link?.id ?? null);
    if (!swapVisibilityOf(context, preCheck, preLedIds).canRead) throw swapNotFound();
    if (!context.link || preCheck.recipientLinkId !== context.link.id) throw notRecipient();

    const serviceIds = [
        preCheck.requesterAssignment.schedule.serviceId,
        ...(preCheck.targetAssignment ? [preCheck.targetAssignment.schedule.serviceId] : []),
    ];
    await reconcileServiceHoursIfOutdated(context.church.id, { id: { in: serviceIds } });

    const now = new Date();
    await expireStartedSwaps(now, context.church.id);
    const outcome = await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        const actorLinkId = currentContext.link?.id ?? null;

        // adr-0004: allow-deleted — reads soft-deletable relations so we can explicitly check deletedAt invariants below.
        const swap = await tx.swapRequest.findFirst({
            where: { id: swapId, churchId: currentContext.church.id },
            select: {
                id: true,
                churchId: true,
                ministryId: true,
                kind: true,
                status: true,
                requesterLinkId: true,
                recipientLinkId: true,
                ministry: { select: { deletedAt: true } },
                requesterLink: {
                    select: { id: true, active: true, consentState: true, person: { select: { userId: true } } },
                },
                recipientLink: {
                    select: { id: true, active: true, consentState: true, person: { select: { userId: true } } },
                },
                requesterAssignment: { select: acceptAssignmentSelect },
                targetAssignment: { select: acceptAssignmentSelect },
            },
        });
        const ledIds = await ledMinistryIdsOf(tx, actorLinkId);
        if (!swap || !swapVisibilityOf(currentContext, swap, ledIds).canRead) throw swapNotFound();
        if (!actorLinkId || swap.recipientLinkId !== actorLinkId) throw notRecipient();
        if (!currentContext.church.active) throw churchInactive();
        if (swap.status !== "pending") throw swapNotPending();

        if (swap.ministry.deletedAt !== null) throw assignmentIneligible();

        if (!swap.recipientLink || !swap.recipientLink.active || !swap.recipientLink.person.userId) {
            throw recipientIneligible();
        }
        if (isAwaitingConsent(currentContext.church.requireConsent, swap.recipientLink.consentState)) {
            throw awaitingConsentError();
        }
        if (
            !swap.requesterLink ||
            !swap.requesterLinkId ||
            !swap.requesterLink.active ||
            !swap.requesterLink.person.userId ||
            isAwaitingConsent(currentContext.church.requireConsent, swap.requesterLink.consentState)
        ) {
            throw requesterIneligible();
        }

        if (swap.kind === "handover") {
            const serving = await tx.ministryPerson.findFirst({
                where: { ministryId: swap.ministryId, linkId: actorLinkId, ...notDeleted },
                select: { id: true },
            });
            if (!serving) throw recipientIneligible();
        }

        const reqAssign = swap.requesterAssignment;
        assertAcceptedAssignmentEligible(reqAssign, swap.requesterLinkId, now);

        const targetAssign = swap.targetAssignment;
        if (swap.kind === "swap") {
            if (!targetAssign) throw assignmentIneligible();
            assertAcceptedAssignmentEligible(targetAssign, actorLinkId, now);
            if (reqAssign.scheduleId === targetAssign.scheduleId && reqAssign.positionId === targetAssign.positionId) {
                throw collisionError();
            }
        }

        const collisionChecks: Prisma.AssignmentWhereInput[] = [
            {
                scheduleId: reqAssign.scheduleId,
                positionId: reqAssign.positionId,
                linkId: actorLinkId,
                ...(targetAssign && { id: { not: targetAssign.id } }),
            },
        ];
        if (swap.kind === "swap" && targetAssign) {
            collisionChecks.push({
                scheduleId: targetAssign.scheduleId,
                positionId: targetAssign.positionId,
                linkId: swap.requesterLinkId,
                id: { not: reqAssign.id },
            });
        }
        const collision = await tx.assignment.findFirst({
            where: { ...notDeleted, status: { not: "declined" }, OR: collisionChecks },
            select: { id: true },
        });
        if (collision) throw collisionError();

        // Logically delete original Assignment(s) first so the unique index is free for the new Confirmed rows
        const removedIds = [reqAssign.id, ...(targetAssign ? [targetAssign.id] : [])];
        await tx.assignment.updateMany({
            where: { id: { in: removedIds }, ...notDeleted },
            data: { deletedAt: now },
        });

        const resultRecipient = await tx.assignment.create({
            data: {
                scheduleId: reqAssign.scheduleId,
                positionId: reqAssign.positionId,
                linkId: actorLinkId,
                status: "confirmed",
                respondedAt: now,
            },
            select: { id: true },
        });

        const resultRequester =
            swap.kind === "swap" && targetAssign
                ? await tx.assignment.create({
                      data: {
                          scheduleId: targetAssign.scheduleId,
                          positionId: targetAssign.positionId,
                          linkId: swap.requesterLinkId,
                          status: "confirmed",
                          respondedAt: now,
                      },
                      select: { id: true },
                  })
                : null;

        const updatedSwap = await tx.swapRequest.update({
            where: { id: swap.id },
            data: {
                status: "accepted",
                resolvedAt: now,
                resultRecipientAssignmentId: resultRecipient.id,
                resultRequesterAssignmentId: resultRequester?.id ?? null,
            },
            select: swapWriteSelect,
        });

        const { requesterNotificationId } = await notifySwapAccepted(tx, currentContext.church, updatedSwap);

        await handoffAcceptedAssignments(tx, currentContext.church.id, {
            removedAssignmentIds: removedIds,
            partyPersonIds: [updatedSwap.requesterLink!.personId, updatedSwap.recipientLink!.personId],
            created: [
                {
                    assignmentId: resultRecipient.id,
                    personId: updatedSwap.recipientLink!.personId,
                    startsAt: reqAssign.schedule.service.startsAt!,
                    endsAt: reqAssign.schedule.service.endsAt!,
                    positionId: reqAssign.positionId,
                    notificationId: null,
                },
                ...(resultRequester && targetAssign
                    ? [
                          {
                              assignmentId: resultRequester.id,
                              personId: updatedSwap.requesterLink!.personId,
                              startsAt: targetAssign.schedule.service.startsAt!,
                              endsAt: targetAssign.schedule.service.endsAt!,
                              positionId: targetAssign.positionId,
                              notificationId: requesterNotificationId,
                          },
                      ]
                    : []),
            ],
            now,
        });

        // Bump Schedule.updatedAt above both Schedule and Service updatedAt (matching toSchedule's ETag computation)
        // without touching publishedAt or requiresPublicationVersion.
        const effectiveUpdatedAt = (assign: typeof reqAssign) =>
            new Date(Math.max(assign.schedule.updatedAt.getTime(), assign.schedule.service.updatedAt.getTime()));
        const affectedSchedules = new Map<string, Date>([[reqAssign.scheduleId, effectiveUpdatedAt(reqAssign)]]);
        if (targetAssign && !affectedSchedules.has(targetAssign.scheduleId)) {
            affectedSchedules.set(targetAssign.scheduleId, effectiveUpdatedAt(targetAssign));
        }
        const maxScheduleUpdatedAt = [...affectedSchedules.values()].reduce((max, date) => (date > max ? date : max), new Date(0));
        await tx.schedule.updateMany({
            where: { id: { in: [...affectedSchedules.keys()] }, ...notDeleted },
            data: { updatedAt: nextUpdatedAt(maxScheduleUpdatedAt) },
        });

        // Auto-void competing Pending requests that would now cause a (scheduleId, positionId) collision
        const gainedKeys = new Set<string>([occupancyKey(actorLinkId, reqAssign.scheduleId, reqAssign.positionId)]);
        if (swap.kind === "swap" && targetAssign) {
            gainedKeys.add(occupancyKey(swap.requesterLinkId, targetAssign.scheduleId, targetAssign.positionId));
        }
        const otherPending = await tx.swapRequest.findMany({
            where: { churchId: currentContext.church.id, ministryId: swap.ministryId, status: "pending", id: { not: swap.id } },
            select: {
                id: true,
                kind: true,
                requesterLinkId: true,
                recipientLinkId: true,
                requesterAssignment: { select: { scheduleId: true, positionId: true } },
                targetAssignment: { select: { scheduleId: true, positionId: true } },
            },
        });
        const collidingPending = otherPending.filter((other) => {
            const recipientCollides =
                other.recipientLinkId !== null &&
                gainedKeys.has(
                    occupancyKey(other.recipientLinkId, other.requesterAssignment.scheduleId, other.requesterAssignment.positionId),
                );
            const requesterCollides =
                other.kind === "swap" &&
                other.requesterLinkId !== null &&
                other.targetAssignment !== null &&
                gainedKeys.has(occupancyKey(other.requesterLinkId, other.targetAssignment.scheduleId, other.targetAssignment.positionId));
            return recipientCollides || requesterCollides;
        });
        if (collidingPending.length > 0) {
            const collidingIds = collidingPending.map((o) => o.id);
            await tx.swapRequest.updateMany({
                where: { id: { in: collidingIds }, status: "pending" },
                data: { status: "void", voidReason: "positionAlreadyFilled", resolvedAt: now },
            });
            const voidedRows = await tx.swapRequest.findMany({
                where: { id: { in: collidingIds } },
                select: swapNotificationRowSelect,
            });
            await notifyVoidedSwaps(tx, currentContext.church, voidedRows, {
                voidReason: "positionAlreadyFilled",
                causingLinkId: actorLinkId,
            });
            await auditMany(
                collidingPending.map((other) => ({
                    action: "swap.void",
                    entity: "swapRequest",
                    entityId: other.id,
                    userId: currentContext.actor.userId,
                    churchId: currentContext.church.id,
                    metadata: {
                        kind: other.kind,
                        ministryId: swap.ministryId,
                        voidReason: "positionAlreadyFilled",
                        causedBySwapId: swap.id,
                        resolvedAt: now.toISOString(),
                    },
                })),
                tx,
            );
        }

        await audit(
            {
                action: "swap.accept",
                entity: "swapRequest",
                entityId: swap.id,
                userId: currentContext.actor.userId,
                churchId: currentContext.church.id,
                metadata: {
                    kind: swap.kind,
                    ministryId: swap.ministryId,
                    requesterAssignmentId: reqAssign.id,
                    ...(targetAssign && { targetAssignmentId: targetAssign.id }),
                    ...(resultRequester && { resultRequesterAssignmentId: resultRequester.id }),
                    resultRecipientAssignmentId: resultRecipient.id,
                    resolvedAt: now.toISOString(),
                },
            },
            tx,
        );

        const events: WebhookEvent[] = [
            {
                churchId: currentContext.church.id,
                type: "assignment.removed",
                data: {
                    scheduleId: reqAssign.scheduleId,
                    serviceId: reqAssign.schedule.serviceId,
                    ministryId: reqAssign.schedule.ministryId,
                    assignmentId: reqAssign.id,
                    positionId: reqAssign.positionId,
                },
            },
            ...(targetAssign
                ? [
                      {
                          churchId: currentContext.church.id,
                          type: "assignment.removed" as const,
                          data: {
                              scheduleId: targetAssign.scheduleId,
                              serviceId: targetAssign.schedule.serviceId,
                              ministryId: targetAssign.schedule.ministryId,
                              assignmentId: targetAssign.id,
                              positionId: targetAssign.positionId,
                          },
                      },
                  ]
                : []),
            {
                churchId: currentContext.church.id,
                type: "assignment.added",
                data: {
                    scheduleId: reqAssign.scheduleId,
                    serviceId: reqAssign.schedule.serviceId,
                    ministryId: reqAssign.schedule.ministryId,
                    assignmentId: resultRecipient.id,
                    positionId: reqAssign.positionId,
                },
            },
            ...(resultRequester && targetAssign
                ? [
                      {
                          churchId: currentContext.church.id,
                          type: "assignment.added" as const,
                          data: {
                              scheduleId: targetAssign.scheduleId,
                              serviceId: targetAssign.schedule.serviceId,
                              ministryId: targetAssign.schedule.ministryId,
                              assignmentId: resultRequester.id,
                              positionId: targetAssign.positionId,
                          },
                      },
                  ]
                : []),
        ];

        const identities = await resolveSwapIdentities(tx, [updatedSwap], currentContext, ledIds);
        return { detail: toSwapRequest(updatedSwap, currentContext, ledIds, identities, now), events };
    });

    await emitEvents(outcome.events);
    return outcome.detail;
}

async function resolvePendingSwap(
    context: ChurchContext,
    swapId: string,
    transition: { status: "refused" | "withdrawn"; requiredRole: "recipient" | "requester"; action: "swap.refuse" | "swap.withdraw" },
): Promise<SwapRequestDetail> {
    authorize(context, "church:swaps");

    const now = new Date();
    await expireStartedSwaps(now, context.church.id);
    return db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        const actorLinkId = currentContext.link?.id ?? null;

        const swap = await tx.swapRequest.findFirst({
            where: { id: swapId, churchId: currentContext.church.id },
            select: { id: true, kind: true, ministryId: true, status: true, requesterLinkId: true, recipientLinkId: true },
        });
        const ledIds = await ledMinistryIdsOf(tx, actorLinkId);
        if (!swap || !swapVisibilityOf(currentContext, swap, ledIds).canRead) throw swapNotFound();
        if (transition.requiredRole === "recipient" && (!actorLinkId || swap.recipientLinkId !== actorLinkId)) throw notRecipient();
        if (transition.requiredRole === "requester" && (!actorLinkId || swap.requesterLinkId !== actorLinkId)) throw notRequester();
        if (!currentContext.church.active) throw churchInactive();
        if (swap.status !== "pending") throw swapNotPending();

        const updated = await tx.swapRequest.update({
            where: { id: swap.id },
            data: { status: transition.status, resolvedAt: now },
            select: swapWriteSelect,
        });

        if (transition.status === "refused") {
            await notifySwapRefused(tx, currentContext.church, updated);
        } else {
            await notifySwapWithdrawn(tx, currentContext.church, updated);
        }

        await audit(
            {
                action: transition.action,
                entity: "swapRequest",
                entityId: swap.id,
                userId: currentContext.actor.userId,
                churchId: currentContext.church.id,
                metadata: { kind: swap.kind, ministryId: swap.ministryId, resolvedAt: now.toISOString() },
            },
            tx,
        );

        const identities = await resolveSwapIdentities(tx, [updated], currentContext, ledIds);
        return toSwapRequest(updated, currentContext, ledIds, identities, now);
    });
}

/**
 * Recipient refuses a Pending Swap or Handover (no reason, no webhooks). Allowed even during time zone review.
 */
export function refuseSwap(context: ChurchContext, swapId: string): Promise<SwapRequestDetail> {
    return resolvePendingSwap(context, swapId, { status: "refused", requiredRole: "recipient", action: "swap.refuse" });
}

/**
 * Requester withdraws their Pending Swap or Handover before it is answered (no webhooks). Allowed even during time zone
 * review.
 */
export function withdrawSwap(context: ChurchContext, swapId: string): Promise<SwapRequestDetail> {
    return resolvePendingSwap(context, swapId, { status: "withdrawn", requiredRole: "requester", action: "swap.withdraw" });
}
