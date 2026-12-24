"use client";

import { useRouter } from "next/navigation";
import { useTimeZone } from "next-intl";
import { useEffect } from "react";
import { TIME_ZONE_COOKIE } from "@/i18n/time-zone";

/** Keeps the browser's time zone in the cookie the server reads. Returns it. */
function saveDetectedTimeZone() {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const current = document.cookie.match(new RegExp(`(?:^|; )${TIME_ZONE_COOKIE}=([^;]*)`))?.[1];
    if (detected && decodeURIComponent(current ?? "") !== detected) {
        document.cookie = `${TIME_ZONE_COOKIE}=${encodeURIComponent(detected)}; path=/; max-age=31536000; samesite=lax`;
    }
    return detected;
}

/**
 * The server can't know the visitor's time zone: on every page, this stores the browser's in a cookie, used when the person
 * has no time zone preference. It renders nothing again: that is for the pages with `DatesInReaderTimeZone`.
 */
export function TimeZoneDetector() {
    useEffect(() => {
        saveDetectedTimeZone();
    }, []);

    return null;
}

/** Renders the page again when it was rendered in another zone than the browser's: see `DatesInReaderTimeZone`. */
export function RefreshInDetectedTimeZone() {
    const router = useRouter();
    const renderedTimeZone = useTimeZone();

    useEffect(() => {
        // Before the detector, whose effect runs later: the refresh takes the cookie with it
        const detected = saveDetectedTimeZone();
        if (detected && renderedTimeZone !== detected) router.refresh();
    }, [renderedTimeZone, router]);

    return null;
}
