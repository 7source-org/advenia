"use client";

import { BellIcon, CheckCheckIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useTransition } from "react";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/app/(app)/notifications/actions";
import { toastFailure } from "@/components/action-failure";
import { formatNotifiedDate } from "@/components/format-notified-date";
import { buttonVariants } from "@/components/ui/button";
import {
    type AssignmentChange,
    type NotificationKind,
    assignmentRole,
    churchExportPath,
    isLeaderKind,
    isPrivacyKind,
    isSwapKind,
    leaderCount,
    myChurchPath,
} from "@/features/notifications/kinds";
import type { NotifiedSwap } from "@/features/notifications/schemas";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useServerAction } from "@/hooks/use-server-action";
import { cn } from "@/lib/utils";

/** A Notification as the bell shows it (plain data from the shell's server component). */
export type BellNotification = {
    id: string;
    kind: NotificationKind;
    /** A reminder: how many days before the Service (null otherwise) */
    days: number | null;
    /** A Swap or Handover Notification's structured payload (null otherwise) */
    swap: NotifiedSwap | null;
    /** The export a Church export Notification is about (null otherwise) */
    churchExport: { id: string } | null;
    church: { id: string; slug: string; name: string };
    assignments: {
        ministry: string;
        position: string | null;
        startsAt: string | null;
        localDate?: string;
        timeZone: string;
        change: AssignmentChange;
    }[];
    read: boolean;
    createdAt: string;
};

type NotificationBellProps = {
    unread: number;
    /** The most recent Notifications, newest first */
    notifications: BellNotification[];
};

/** What a bell item says and where it leads: Consent and Privacy notice items open the Church in "My Churches", Swaps open the request directly, a WhatsApp disconnection the Church settings, a Church export its file, the others the Church. */
function presentation(notification: BellNotification, t: ReturnType<typeof useTranslations<"Notifications">>) {
    const { kind, church, assignments, swap } = notification;
    const count = assignments.length;
    if (isPrivacyKind(kind)) return { title: t(kind), path: myChurchPath(church.id) };
    if (isSwapKind(kind)) {
        const swapKind = swap?.kind ?? "swap";
        const path = swap ? `/${church.slug}/swaps?request=${swap.requestId}` : `/${church.slug}/swaps`;
        return { title: t(`${kind}.${swapKind}`), path };
    }
    // A leader's message: titled by the declines it states (the kept Assignments it may also list are named inside)
    if (isLeaderKind(kind)) return { title: t(kind, { count: leaderCount(kind, assignments) }), path: `/${church.slug}/schedules` };
    if (kind === "reminder") return { title: t("reminder", { days: notification.days ?? 1 }), path: `/${church.slug}` };
    if (kind === "deadlineReminder") return { title: t("deadlineReminder"), path: `/${church.slug}` };
    if (kind === "churchExportReady")
        return {
            title: t("churchExportReady"),
            path: notification.churchExport ? churchExportPath(church.slug, notification.churchExport.id) : `/${church.slug}/settings`,
        };
    if (kind === "whatsappDisconnected") return { title: t("whatsappDisconnected"), path: `/${church.slug}/settings` };
    if (kind === "assistantBudget") return { title: t("assistantBudget"), path: `/${church.slug}/assistant/usage` };
    return {
        title: assignments.every(({ change }) => change === "added") ? t("assignments", { count }) : t("assignmentsChanged", { count }),
        path: `/${church.slug}`,
    };
}

/** The person's Notifications across their Churches: unread count, the latest ones, mark as read. */
export function NotificationBell({ unread, notifications }: NotificationBellProps) {
    const t = useTranslations("Notifications");
    const tSwaps = useTranslations("Swaps");
    const call = useServerAction();
    const format = useFormatter();
    const router = useRouter();
    const [pending, startTransition] = useTransition();

    const open = (notification: BellNotification, path: string) =>
        startTransition(async () => {
            if (!notification.read) {
                const result = await call(markNotificationReadAction, notification.id);
                if (!result.ok) toastFailure(result);
                // Without a connection the page it leads to would not open either: this one stays
                if (!result.ok && result.code === "NO_CONNECTION") return;
            }
            router.push(path);
        });
    const markAll = () =>
        startTransition(async () => {
            const result = await call(markAllNotificationsReadAction);
            if (!result.ok) toastFailure(result);
        });

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "relative")}
                aria-label={unread ? t("bellUnread", { count: unread }) : t("bell")}>
                <BellIcon />
                {unread > 0 && (
                    <span
                        aria-hidden
                        className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                        {unread > 99 ? "99+" : unread}
                    </span>
                )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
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
                            const [first] = notification.assignments;
                            const firstDate = first
                                ? formatNotifiedDate(format, first, { weekday: "short", day: "numeric", month: "short" })
                                : null;
                            const { title, path } = presentation(notification, t);
                            return (
                                <DropdownMenuItem
                                    key={notification.id}
                                    disabled={pending}
                                    className={cn("flex flex-col items-start gap-0.5", !notification.read && "bg-secondary")}
                                    render={<Link href={path} prefetch={false} />}
                                    onClick={(event) => {
                                        event.preventDefault();
                                        open(notification, path);
                                    }}>
                                    <span className="flex w-full items-center gap-2">
                                        {!notification.read && <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />}
                                        <span className={cn("text-sm", !notification.read && "font-semibold")}>{title}</span>
                                        {!notification.read && <span className="sr-only">{t("unread")}</span>}
                                    </span>
                                    {notification.kind === "swapVoided" && notification.swap?.voidReason && (
                                        <span className="text-xs text-muted-foreground">
                                            {tSwaps(`voidReason.${notification.swap.voidReason}`)}
                                        </span>
                                    )}
                                    {first && firstDate && (
                                        <span className="text-xs text-muted-foreground">
                                            {t("firstAssignment", {
                                                date: firstDate,
                                                ministry: assignmentRole(first),
                                            })}
                                        </span>
                                    )}
                                    <span className="text-xs text-muted-foreground">
                                        {t("from", {
                                            church: notification.church.name,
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
