"use client";

import { BellIcon, CheckCheckIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useTransition } from "react";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/app/(app)/notifications/actions";
import { toastFailure } from "@/components/action-failure";
import { formatNotifiedDate } from "@/components/format-notified-date";
import { buttonVariants } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type NotificationKind, isLeaderKind, isPrivacyKind, isSwapKind } from "@/features/notifications/kinds";
import type { NotifiedSwap } from "@/features/notifications/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { cn } from "@/lib/utils";
import { NavigationLink } from "./link-pending";

/** A Notification as the bell shows it (only the fields rendered, projected by `toBellNotification`). */
export type BellNotification = {
    id: string;
    kind: NotificationKind;
    /** Where choosing this Notification leads */
    path: string;
    churchName: string;
    /** Reminder days, leader decline/kept count, or total Assignments count (null when the kind uses no count) */
    count: number | null;
    /** `assignments` kind: true when any Assignment changed, was removed or cancelled rather than added */
    assignmentsChanged: boolean;
    /** Swap/Handover kinds: "swap" or "handover" (null otherwise) */
    swapKind: NotifiedSwap["kind"] | null;
    /** `swapVoided` kind: why the request became Void (null otherwise) */
    voidReason: NonNullable<NotifiedSwap["voidReason"]> | null;
    /** The first Assignment shown in the bell line (null when there are none) */
    firstAssignment: {
        role: string;
        startsAt: string | null;
        localDate?: string;
        timeZone: string;
    } | null;
    read: boolean;
    createdAt: string;
};

type NotificationBellProps = {
    unread: number;
    /** The most recent Notifications, newest first */
    notifications: BellNotification[];
};

/** What a bell item's title says. */
function titleOf(notification: BellNotification, t: ReturnType<typeof useTranslations<"Notifications">>) {
    const { kind, count, assignmentsChanged, swapKind } = notification;
    if (isPrivacyKind(kind)) return t(kind);
    if (isSwapKind(kind)) return t(`${kind}.${swapKind ?? "swap"}`);
    if (isLeaderKind(kind)) return t(kind, { count: count ?? 0 });
    if (kind === "reminder") return t("reminder", { days: count ?? 1 });
    if (kind === "deadlineReminder") return t("deadlineReminder");
    if (kind === "churchExportReady") return t("churchExportReady");
    if (kind === "whatsappDisconnected") return t("whatsappDisconnected");
    if (kind === "assistantBudget") return t("assistantBudget");
    return assignmentsChanged ? t("assignmentsChanged", { count: count ?? 0 }) : t("assignments", { count: count ?? 0 });
}

/** The person's Notifications across their Churches: unread count, the latest ones, mark as read. */
export function NotificationBell({ unread, notifications }: NotificationBellProps) {
    const t = useTranslations("Notifications");
    const tSwaps = useTranslations("Swaps");
    const call = useServerAction();
    const format = useFormatter();
    const [pending, startTransition] = useTransition();

    const markRead = (notification: BellNotification) => {
        if (notification.read) return;
        // Let the link navigate (or open a new tab on Ctrl/Cmd/middle-click) without waiting for this write
        void call(markNotificationReadAction, notification.id).then((result) => {
            if (!result.ok) toastFailure(result);
        });
    };
    const markAll = () =>
        startTransition(async () => {
            const result = await call(markAllNotificationsReadAction);
            if (!result.ok) toastFailure(result);
        });

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "relative")}
                aria-label={unread ? t("bellUnread", { count: unread }) : t("bell")}>
                <BellIcon />
                {unread > 0 && (
                    <span
                        aria-hidden
                        className="absolute top-0 right-0 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground">
                        {unread > 99 ? "99+" : unread}
                    </span>
                )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-96 max-w-[calc(100vw-2rem)]">
                <DropdownMenuGroup>
                    <DropdownMenuLabel className="flex items-center justify-between gap-2">
                        <span>{t("title")}</span>
                    </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                {notifications.length === 0 ? (
                    <p className="px-2 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
                ) : (
                    <DropdownMenuGroup>
                        {notifications.map((notification) => {
                            const first = notification.firstAssignment;
                            const firstDate = first
                                ? formatNotifiedDate(format, first, "table", { weekday: "short", year: undefined })
                                : null;
                            const title = titleOf(notification, t);
                            return (
                                <DropdownMenuItem
                                    key={notification.id}
                                    disabled={pending}
                                    className={cn("flex flex-col items-start gap-0.5", !notification.read && "bg-secondary")}
                                    render={<NavigationLink href={notification.path} prefetch={false} />}
                                    onClick={() => markRead(notification)}
                                    onAuxClick={(event) => {
                                        if (event.button === 1) markRead(notification);
                                    }}>
                                    <span className="flex w-full items-center gap-2">
                                        {!notification.read && <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />}
                                        <span className={cn("text-base", !notification.read && "font-semibold")}>{title}</span>
                                        {!notification.read && <span className="sr-only">{t("unread")}</span>}
                                    </span>
                                    {notification.voidReason && (
                                        <span className="text-sm text-muted-foreground">
                                            {tSwaps(`voidReason.${notification.voidReason}`)}
                                        </span>
                                    )}
                                    {first && firstDate && (
                                        <span className="text-sm text-muted-foreground">
                                            {t("firstAssignment", {
                                                date: firstDate,
                                                ministry: first.role,
                                            })}
                                        </span>
                                    )}
                                    <span className="text-sm text-muted-foreground">
                                        {t("from", {
                                            church: notification.churchName,
                                            when: format.relativeTime(new Date(notification.createdAt)),
                                        })}
                                    </span>
                                </DropdownMenuItem>
                            );
                        })}
                    </DropdownMenuGroup>
                )}
                {unread > 0 && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled={pending} onClick={markAll}>
                            <CheckCheckIcon /> {t("markAllRead")}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
