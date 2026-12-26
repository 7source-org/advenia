import type { BellNotification } from "@/components/layout/notification-bell";
import {
    assignmentRole,
    churchExportPath,
    isLeaderKind,
    isPrivacyKind,
    isSwapKind,
    leaderCount,
    myChurchPath,
} from "@/features/notifications/kinds";
import type { MyNotification } from "@/features/notifications/schemas";

/** Where clicking a Notification leads. */
function notificationPath({ kind, church, swap, churchExport }: MyNotification): string {
    if (isPrivacyKind(kind)) return myChurchPath(church.id);
    if (isSwapKind(kind)) return swap ? `/${church.slug}/swaps?request=${swap.requestId}` : `/${church.slug}/swaps`;
    if (isLeaderKind(kind)) return `/${church.slug}/schedules`;
    if (kind === "churchExportReady") return churchExport ? churchExportPath(church.slug, churchExport.id) : `/${church.slug}/settings`;
    if (kind === "whatsappDisconnected") return `/${church.slug}/settings`;
    if (kind === "assistantBudget") return `/${church.slug}/assistant/usage`;
    return `/${church.slug}`;
}

/** The count a Notification's title interpolates, or null when its kind uses none. */
function notificationCount({ kind, days, assignments }: MyNotification): number | null {
    if (isLeaderKind(kind)) return leaderCount(kind, assignments);
    if (kind === "reminder") return days ?? 1;
    if (kind === "assignments") return assignments.length;
    return null;
}

/** Names every field sent to the bell: leaves out unused assignments, swap names, export expiry, notes and summaries. */
export function toBellNotification(notification: MyNotification): BellNotification {
    const [first] = notification.assignments;
    return {
        id: notification.id,
        kind: notification.kind,
        path: notificationPath(notification),
        churchName: notification.church.name,
        count: notificationCount(notification),
        assignmentsChanged: notification.kind === "assignments" && notification.assignments.some(({ change }) => change !== "added"),
        swapKind: isSwapKind(notification.kind) ? (notification.swap?.kind ?? "swap") : null,
        voidReason: notification.kind === "swapVoided" ? (notification.swap?.voidReason ?? null) : null,
        firstAssignment: first
            ? {
                  role: assignmentRole(first),
                  startsAt: first.startsAt,
                  ...(first.localDate !== undefined && { localDate: first.localDate }),
                  timeZone: first.timeZone,
              }
            : null,
        read: notification.readAt !== null,
        createdAt: notification.createdAt.toISOString(),
    };
}
