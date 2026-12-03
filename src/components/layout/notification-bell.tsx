"use client";

import { BellIcon, CheckCheckIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/app/(app)/notifications/actions";
import { buttonVariants } from "@/components/ui/button";
import { assignmentRole } from "@/features/notifications/schemas";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** A Notification as the bell shows it (plain data from the shell's server component). */
export type BellNotification = {
    id: string;
    church: { slug: string; name: string };
    assignments: { ministry: string; position: string | null; startsAt: string; timeZone: string }[];
    read: boolean;
    createdAt: string;
};

type NotificationBellProps = {
    unread: number;
    /** The most recent Notifications, newest first */
    notifications: BellNotification[];
};

/** The person's Notifications across their Churches: unread count, the latest ones, mark as read. */
export function NotificationBell({ unread, notifications }: NotificationBellProps) {
    const t = useTranslations("Notifications");
    const format = useFormatter();
    const router = useRouter();
    const [pending, startTransition] = useTransition();

    const open = (notification: BellNotification) =>
        startTransition(async () => {
            if (!notification.read) {
                const result = await markNotificationReadAction(notification.id);
                if (!result.ok) toast.error(result.error);
            }
            router.push(`/${notification.church.slug}`);
        });
    const markAll = () =>
        startTransition(async () => {
            const result = await markAllNotificationsReadAction();
            if (!result.ok) toast.error(result.error);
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
                            return (
                                <DropdownMenuItem
                                    key={notification.id}
                                    disabled={pending}
                                    className={cn("flex flex-col items-start gap-0.5", !notification.read && "bg-secondary")}
                                    render={<Link href={`/${notification.church.slug}`} prefetch={false} />}
                                    onClick={(event) => {
                                        event.preventDefault();
                                        open(notification);
                                    }}>
                                    <span className="flex w-full items-center gap-2">
                                        {!notification.read && <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />}
                                        <span className={cn("text-sm", !notification.read && "font-semibold")}>
                                            {t("assignments", { count: notification.assignments.length })}
                                        </span>
                                        {!notification.read && <span className="sr-only">{t("unread")}</span>}
                                    </span>
                                    {first && (
                                        <span className="text-xs text-muted-foreground">
                                            {t("firstAssignment", {
                                                date: format.dateTime(new Date(first.startsAt), {
                                                    weekday: "short",
                                                    day: "numeric",
                                                    month: "short",
                                                    timeZone: first.timeZone,
                                                }),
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
