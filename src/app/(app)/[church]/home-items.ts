import type { HomeSwapRequest } from "@/features/home/schemas";
import type { MyAssignment } from "@/features/schedules/schemas";
import type { HomeAssignmentCardItem } from "./home-assignments-list";
import { toOwnConflict } from "./schedules/own-conflict";
import { toAssignmentLine } from "./swaps/assignment-line";

// What the Home sends the browser of each record: the fields its cards show or send back, and nothing else.

export function toReceivedSwapItem(swap: HomeSwapRequest) {
    return {
        id: swap.id,
        kind: swap.kind,
        ministry: { name: swap.ministry.name, icon: swap.ministry.icon, color: swap.ministry.color },
        requesterName: swap.requester?.name ?? null,
        requesterAssignment: toAssignmentLine(swap.requesterAssignment),
        targetAssignment: swap.targetAssignment && toAssignmentLine(swap.targetAssignment),
        reason: swap.reason ?? null,
        canAccept: swap.canAccept,
        canRefuse: swap.canRefuse,
        acceptBlocker: swap.acceptBlocker,
        conflicts: (swap.conflicts ?? []).map(toOwnConflict),
    };
}

export type ReceivedSwapItem = ReturnType<typeof toReceivedSwapItem>;

/** Without its reason, which the card does not show. */
export function toSentSwapItem(swap: HomeSwapRequest) {
    return {
        id: swap.id,
        kind: swap.kind,
        ministry: { name: swap.ministry.name, icon: swap.ministry.icon, color: swap.ministry.color },
        recipientName: swap.recipient?.name ?? null,
        service: { name: swap.requesterAssignment.service.name, localDate: swap.requesterAssignment.service.localDate },
        canWithdraw: swap.canWithdraw,
    };
}

export type SentSwapItem = ReturnType<typeof toSentSwapItem>;

export function toAssignmentCardItem(assignment: MyAssignment): HomeAssignmentCardItem {
    const { service, ministry } = assignment;
    return {
        id: assignment.id,
        publishedAt: assignment.publishedAt.toISOString(),
        positionName: assignment.positionName,
        status: assignment.status,
        confirmationDeadline: assignment.confirmationDeadline,
        urgencyBadge: assignment.urgencyBadge,
        needsResponse: assignment.needsResponse,
        canConfirm: assignment.canConfirm,
        canDecline: assignment.canDecline,
        canInitiateSwap: assignment.canInitiateSwap,
        swapBlocker: assignment.swapBlocker,
        service: {
            id: service.id,
            name: service.name,
            localDate: service.localDate,
            startTime: service.startTime,
            endTime: service.endTime,
            endsNextDay: service.endsNextDay,
            status: service.status,
            timeStatus: service.timeStatus,
        },
        ministry: { ministryId: ministry.ministryId, name: ministry.name, icon: ministry.icon, color: ministry.color },
        conflicts: assignment.conflicts.map(toOwnConflict),
        pendingSwap: assignment.pendingSwap && { id: assignment.pendingSwap.id, kind: assignment.pendingSwap.kind },
    };
}
