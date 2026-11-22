"use client";

import { useRouter } from "next/navigation";
import { useTimeZone } from "next-intl";
import { useEffect } from "react";
import { TIME_ZONE_COOKIE } from "@/i18n/time-zone";

/**
 * The server can't know the visitor's time zone: this reads it from the browser once and stores it in a cookie,
 * used when the user has no time zone preference. If the page was rendered in another zone, it re-renders once.
 */
export function TimeZoneDetector() {
    const router = useRouter();
    const renderedTimeZone = useTimeZone();

    useEffect(() => {
        const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const current = document.cookie.match(new RegExp(`(?:^|; )${TIME_ZONE_COOKIE}=([^;]*)`))?.[1];
        if (!detected || decodeURIComponent(current ?? "") === detected) return;

        document.cookie = `${TIME_ZONE_COOKIE}=${encodeURIComponent(detected)}; path=/; max-age=31536000; samesite=lax`;
        if (renderedTimeZone !== detected) router.refresh();
    }, [renderedTimeZone, router]);

    return null;
}
