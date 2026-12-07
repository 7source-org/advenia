// Automatic Void hooks and Service-start expiry for Pending Swap and Handover requests.
// Every operational void runs inside the triggering mutation's transaction under the Church lock and writes
// `swapVoided` Notifications in the same transaction (ADR 0008). Service-start expiry (`serviceStarted`) runs
// quietly (no Notification, no audit) both lazily and via the periodic `swaps.expire` job.
import type { Prisma } from "@prisma/client";
import { auditMany } from "@/lib/audit";
import { db, notDeleted } from "@/lib/db";
import { notifyVoidedSwaps, type SwapNotificationChurch, type SwapNotificationRow, swapNotificationRowSelect } from "./notifications";
import type { SwapVoidReason } from "./schemas";

type Tx = Prisma.TransactionClient;

type VoidOptions = {
    voidReason: SwapVoidReason;
    userId: string | null;
    causingLinkId?: string | null;
    now?: Date;
    metadata?: Prisma.InputJsonObject;
};

function startedServiceWhere(now: Date): Prisma.ServiceWhereInput {
    return {
        OR: [{ startsAt: { lte: now } }, { startsAt: null, startReviewUntil: { lte: now } }],
    };
}

function hasServiceStarted(service: { startsAt: Date | null; startReviewUntil: Date | null }, now: Date): boolean {
    return service.startsAt !== null
        ? service.startsAt.getTime() <= now.getTime()
        : service.startReviewUntil !== null && service.startReviewUntil.getTime() <= now.getTime();
}

function isSwapServiceStarted(row: SwapNotificationRow, now: Date): boolean {
    return (
        hasServiceStarted(row.requesterAssignment.schedule.service, now) ||
        (row.targetAssignment !== null && hasServiceStarted(row.targetAssignment.schedule.service, now))
    );
}

async function resolveNotificationChurch(tx: Tx, churchOrId: SwapNotificationChurch | string): Promise<SwapNotificationChurch | null> {
    if (typeof churchOrId !== "string") return churchOrId;
    return tx.church.findFirst({
        where: { id: churchOrId, ...notDeleted },
        select: { id: true, name: true, slug: true, defaultLanguage: true, requireConsent: true },
    });
}

/**
 * Quietly voids every Pending Swap or Handover whose involved Service has started (`startsAt <= now`, or unresolved
 * start whose `startReviewUntil <= now`). Sends no Notification and writes no audit entry; works in deactivated
 * Churches too. Called lazily on Swap reads/writes and periodically by the `swaps.expire` job.
 */
export async function expireStartedSwaps(now = new Date(), churchId?: string, tx: Tx | typeof db = db): Promise<number> {
    const started = startedServiceWhere(now);
    // adr-0004: allow-deleted — expires any still-pending SwapRequest whose Service has started, including in
    // deactivated Churches.
    const { count } = await tx.swapRequest.updateMany({
        where: {
            ...(churchId && { churchId }),
            status: "pending",
            OR: [{ requesterAssignment: { schedule: { service: started } } }, { targetAssignment: { schedule: { service: started } } }],
        },
        data: { status: "void", voidReason: "serviceStarted", resolvedAt: now },
    });
    return count;
}

/**
 * Voids matching Pending Swap/Handover requests inside the caller's transaction: any request whose Service already
 * started expires silently as `serviceStarted`, while active ones turn `void` with `voidReason`, send immediate
 * `swapVoided` Notifications to eligible non-causing parties, and record anonymous `swap.void` audit entries.
 */
async function voidMatchingPendingSwaps(
    tx: Tx,
    churchOrId: SwapNotificationChurch | string,
    where: Prisma.SwapRequestWhereInput,
    { voidReason, userId, causingLinkId = null, now = new Date(), metadata }: VoidOptions,
): Promise<number> {
    const churchId = typeof churchOrId === "string" ? churchOrId : churchOrId.id;
    // adr-0004: allow-deleted — triggering mutations may have just soft-deleted the Assignment, Schedule or Ministry
    // in the same transaction; we still need the snapshot to void and notify Pending SwapRequests.
    const rows = await tx.swapRequest.findMany({
        where: { churchId, status: "pending", ...where },
        select: swapNotificationRowSelect,
    });
    if (!rows.length) return 0;

    const expired: SwapNotificationRow[] = [];
    const active: SwapNotificationRow[] = [];
    for (const row of rows) {
        if (isSwapServiceStarted(row, now)) expired.push(row);
        else active.push(row);
    }

    if (expired.length > 0) {
        await tx.swapRequest.updateMany({
            where: { id: { in: expired.map((row) => row.id) }, status: "pending" },
            data: { status: "void", voidReason: "serviceStarted", resolvedAt: now },
        });
    }

    if (active.length > 0) {
        const activeIds = active.map((row) => row.id);
        await tx.swapRequest.updateMany({
            where: { id: { in: activeIds }, status: "pending" },
            data: { status: "void", voidReason, resolvedAt: now },
        });
        const church = await resolveNotificationChurch(tx, churchOrId);
        if (church) {
            await notifyVoidedSwaps(tx, church, active, { voidReason, causingLinkId });
        }
        await auditMany(
            active.map((row) => ({
                action: "swap.void",
                entity: "swapRequest",
                entityId: row.id,
                userId,
                churchId,
                metadata: {
                    kind: row.kind,
                    ministryId: row.ministryId,
                    voidReason,
                    resolvedAt: now.toISOString(),
                    ...(metadata ?? {}),
                },
            })),
            tx,
        );
    }

    return rows.length;
}

/** Voids Pending requests involving any of the given Assignment ids (remove, move or decline). */
export function voidSwapsForAssignments(
    tx: Tx,
    churchOrId: SwapNotificationChurch | string,
    assignmentIds: readonly string[],
    options: VoidOptions,
): Promise<number> {
    if (!assignmentIds.length) return Promise.resolve(0);
    const ids = [...assignmentIds];
    return voidMatchingPendingSwaps(
        tx,
        churchOrId,
        { OR: [{ requesterAssignmentId: { in: ids } }, { targetAssignmentId: { in: ids } }] },
        options,
    );
}

/** Voids Pending requests involving any Assignment on the removed Schedule. */
export function voidSwapsForSchedule(
    tx: Tx,
    churchOrId: SwapNotificationChurch | string,
    scheduleId: string,
    options: Omit<VoidOptions, "voidReason">,
): Promise<number> {
    return voidMatchingPendingSwaps(
        tx,
        churchOrId,
        { OR: [{ requesterAssignment: { scheduleId } }, { targetAssignment: { scheduleId } }] },
        { ...options, voidReason: "scheduleRemoved" },
    );
}

/** Voids Pending requests involving any Assignment on the cancelled or rescheduled Service. */
export function voidSwapsForService(
    tx: Tx,
    churchOrId: SwapNotificationChurch | string,
    serviceId: string,
    options: VoidOptions & { voidReason: "serviceCancelled" | "serviceRescheduled" },
): Promise<number> {
    return voidMatchingPendingSwaps(
        tx,
        churchOrId,
        { OR: [{ requesterAssignment: { schedule: { serviceId } } }, { targetAssignment: { schedule: { serviceId } } }] },
        options,
    );
}

/** Voids Pending requests belonging to a logically deleted Ministry. */
export function voidSwapsForMinistry(
    tx: Tx,
    churchOrId: SwapNotificationChurch | string,
    ministryId: string,
    options: Omit<VoidOptions, "voidReason">,
): Promise<number> {
    return voidMatchingPendingSwaps(tx, churchOrId, { ministryId }, { ...options, voidReason: "ministryDeleted" });
}

/**
 * Voids Pending requests where a direct leader Assignment (or move) placed either party into the incoming
 * `(scheduleId, positionId)` they would receive on acceptance (`positionAlreadyFilled`, notifying both parties).
 */
export function voidSwapsForFilledPosition(
    tx: Tx,
    churchOrId: SwapNotificationChurch | string,
    { linkId, scheduleId, positionId, ministryId }: { linkId: string; scheduleId: string; positionId: string; ministryId: string },
    options: Omit<VoidOptions, "voidReason">,
): Promise<number> {
    return voidMatchingPendingSwaps(
        tx,
        churchOrId,
        {
            ministryId,
            OR: [
                { recipientLinkId: linkId, requesterAssignment: { scheduleId, positionId } },
                { kind: "swap", requesterLinkId: linkId, targetAssignment: { scheduleId, positionId } },
            ],
        },
        { ...options, voidReason: "positionAlreadyFilled" },
    );
}

/**
 * Voids Pending Handovers where the recipient left or was removed from `MinistryPerson` (`participantUnavailable`).
 * Swap parties and Handover requesters leaving `MinistryPerson` while keeping their Assignment are unaffected.
 */
export function voidHandoversForDepartedRecipient(
    tx: Tx,
    churchOrId: SwapNotificationChurch | string,
    {
        ministryId,
        recipientLinkId,
        userId,
        causingLinkId,
        now,
    }: { ministryId: string; recipientLinkId: string; userId: string | null; causingLinkId: string | null; now?: Date },
): Promise<number> {
    return voidMatchingPendingSwaps(
        tx,
        churchOrId,
        { ministryId, kind: "handover", recipientLinkId },
        { voidReason: "participantUnavailable", userId, causingLinkId, now },
    );
}
