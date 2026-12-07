// Shared Swap/Handover eligibility and collision helpers used by both `swaps` and `schedules` services so UI and
// `/api/v1` expose identical computed flags without duplicating business rules.
import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { can } from "@/lib/auth/permissions";
import { type db, notDeleted } from "@/lib/db";

type Tx = Prisma.TransactionClient | typeof db;

export const occupancyKey = (linkId: string, scheduleId: string, positionId: string) => `${linkId}:${scheduleId}:${positionId}`;

export type OccupancyIndex = {
    occupiesOtherThan: (linkId: string, scheduleId: string, positionId: string, exceptId?: string) => boolean;
};

/** Indexes active (non-deleted, non-Declined) Assignments by `(linkId, scheduleId, positionId)` for O(1) collision checks. */
export function buildOccupancyIndex(
    rows: readonly { id: string; scheduleId: string; positionId: string; linkId: string | null }[],
): OccupancyIndex {
    const occupied = new Map<string, string[]>();
    for (const row of rows) {
        if (!row.linkId) continue;
        const key = occupancyKey(row.linkId, row.scheduleId, row.positionId);
        const list = occupied.get(key);
        if (list) list.push(row.id);
        else occupied.set(key, [row.id]);
    }
    return {
        occupiesOtherThan(linkId, scheduleId, positionId, exceptId) {
            const ids = occupied.get(occupancyKey(linkId, scheduleId, positionId));
            return Boolean(ids?.some((id) => id !== exceptId));
        },
    };
}

/** Whether trading `mine` (held by `actorLinkId`) and `target` (held by `targetLinkId`) avoids no-op and duplicate occupancy. */
export function canPairForSwap(
    mine: { id: string; scheduleId: string; positionId: string },
    target: { id: string; scheduleId: string; positionId: string },
    actorLinkId: string,
    targetLinkId: string,
    index: OccupancyIndex,
): boolean {
    if (mine.scheduleId === target.scheduleId && mine.positionId === target.positionId) return false;
    if (index.occupiesOtherThan(actorLinkId, target.scheduleId, target.positionId, mine.id)) return false;
    if (index.occupiesOtherThan(targetLinkId, mine.scheduleId, mine.positionId, target.id)) return false;
    return true;
}

/** Whether the caller has an active Link with a Login in an active Church and is not awaiting Consent. */
export async function canActorInitiateSwaps(tx: Tx, context: ChurchContext): Promise<boolean> {
    if (!context.church.active || !context.link || !can(context, "church:swaps")) return false;
    const actorLink = await tx.link.findFirst({
        where: { id: context.link.id, churchId: context.church.id, active: true },
        select: { consentState: true, person: { select: { userId: true } } },
    });
    return Boolean(actorLink?.person.userId && !isAwaitingConsent(context.church.requireConsent, actorLink.consentState));
}

/**
 * Computes which colleague Assignments on a published Schedule the caller can legally Swap with, returning a map from
 * colleague Assignment id to the caller's first eligible Assignment id in that Ministry. Returns an empty map when the
 * caller cannot initiate Swaps, the Service is not open, or the caller holds no eligible Assignment in that Ministry.
 */
export async function swappableColleagueAssignments(
    tx: Tx,
    context: ChurchContext,
    {
        scheduleId,
        ministryId,
        serviceOpen,
        canInitiate,
        now,
    }: { scheduleId: string; ministryId: string; serviceOpen: boolean; canInitiate: boolean; now: Date },
): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (!canInitiate || !serviceOpen || !context.link) return result;
    const actorLinkId = context.link.id;

    const openServiceWhere: Prisma.ServiceWhereInput = {
        churchId: context.church.id,
        ...notDeleted,
        pausedAt: null,
        cancelledAt: null,
        startsAt: { gt: now },
        endsAt: { not: null },
    };

    const [myAssignments, colleagueRows, pendingInMinistry] = await Promise.all([
        tx.assignment.findMany({
            where: {
                ...notDeleted,
                linkId: actorLinkId,
                status: { in: ["pending", "confirmed"] },
                schedule: { ...notDeleted, status: "published", ministryId, ministry: notDeleted, service: openServiceWhere },
            },
            select: { id: true, scheduleId: true, positionId: true },
            orderBy: [{ schedule: { service: { localDate: "asc" } } }, { schedule: { service: { startTime: "asc" } } }, { id: "asc" }],
        }),
        tx.assignment.findMany({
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
        tx.swapRequest.findMany({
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
    if (!myEligible.length || !colleagues.length) return result;

    const relevantScheduleIds = [...new Set([scheduleId, ...myEligible.map((a) => a.scheduleId)])];
    const relevantLinkIds = [...new Set([actorLinkId, ...colleagues.map((c) => c.linkId!)])];
    const activeOccupancies = await tx.assignment.findMany({
        where: {
            ...notDeleted,
            status: { not: "declined" },
            scheduleId: { in: relevantScheduleIds },
            linkId: { in: relevantLinkIds },
        },
        select: { id: true, scheduleId: true, positionId: true, linkId: true },
    });
    const index = buildOccupancyIndex(activeOccupancies);

    for (const target of colleagues) {
        const match = myEligible.find((mine) => canPairForSwap(mine, target, actorLinkId, target.linkId!, index));
        if (match) result.set(target.id, match.id);
    }
    return result;
}
