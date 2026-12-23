"use client";

import { MonitorIcon, SmartphoneIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { UserSession } from "@/features/sessions/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { revokeOtherSessionsAction, revokeSessionAction } from "./actions";

/** "Chrome on Windows" from a user agent — good enough to recognize a device, not a full parser. */
export function describeUserAgent(userAgent: string | null) {
    if (!userAgent) return null;
    const browser = [
        ["Edg/", "Edge"],
        ["OPR/", "Opera"],
        ["Firefox/", "Firefox"],
        ["Chrome/", "Chrome"],
        ["Safari/", "Safari"],
    ].find(([token]) => userAgent.includes(token))?.[1];
    const os = [
        ["Android", "Android"],
        ["iPhone", "iOS"],
        ["iPad", "iPadOS"],
        ["Windows", "Windows"],
        ["Mac OS X", "macOS"],
        ["Linux", "Linux"],
    ].find(([token]) => userAgent.includes(token))?.[1];
    const mobile = /Android|iPhone|iPad|Mobile/.test(userAgent);
    return { browser, os, mobile };
}

function SessionRow({ session }: { session: UserSession }) {
    const t = useTranslations("Settings");
    const call = useServerAction();
    const format = useFormatter();
    const [pending, startTransition] = useTransition();
    const device = describeUserAgent(session.userAgent);
    const Icon = device?.mobile ? SmartphoneIcon : MonitorIcon;
    const name =
        device?.browser && device.os
            ? t("deviceName", { browser: device.browser, os: device.os })
            : (device?.browser ?? device?.os ?? t("unknownDevice"));

    return (
        <li className="flex items-center gap-3 py-3">
            <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 font-medium">
                    {name}
                    {session.current && <Badge variant="secondary">{t("thisDevice")}</Badge>}
                </span>
                <span className="text-sm text-muted-foreground">
                    {t("sessionDetails", {
                        ip: session.ipAddress ?? "—",
                        lastActive: format.relativeTime(session.lastActiveAt),
                    })}
                </span>
            </div>
            {!session.current && (
                <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    aria-label={t("signOutDevice", { device: name })}
                    onClick={() =>
                        startTransition(async () => {
                            const result = await call(revokeSessionAction, session.id);
                            if (result.ok) toast.success(t("sessionRevoked"));
                            else toastFailure(result);
                        })
                    }>
                    {t("signOut")}
                </Button>
            )}
        </li>
    );
}

export function SessionsCard({ sessions }: { sessions: UserSession[] }) {
    const t = useTranslations("Settings");
    const call = useServerAction();
    const [pending, startTransition] = useTransition();
    const others = sessions.filter((session) => !session.current).length;

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("sessionsTitle")}</CardTitle>
                <CardDescription>{t("sessionsDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
                <ul className="divide-y">
                    {sessions.map((session) => (
                        <SessionRow key={session.id} session={session} />
                    ))}
                </ul>
                {others > 0 && (
                    <Button
                        variant="outline"
                        className="self-start"
                        disabled={pending}
                        onClick={() =>
                            startTransition(async () => {
                                const result = await call(revokeOtherSessionsAction);
                                if (result.ok) toast.success(t("otherSessionsRevoked", { count: result.data.revoked }));
                                else toastFailure(result);
                            })
                        }>
                        {t("signOutOthers")}
                    </Button>
                )}
            </CardContent>
        </Card>
    );
}
