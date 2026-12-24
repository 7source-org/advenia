import { cookies } from "next/headers";
import { RefreshInDetectedTimeZone } from "@/components/time-zone-detector";
import { TIME_ZONE_COOKIE, isTimeZone } from "@/i18n/time-zone";
import { getSession } from "@/lib/auth";

/**
 * Goes in every page or layout that shows a date in the reader's time zone. On a first visit the server does not know that zone
 * yet, so the page is rendered once more when the browser's is another. Whoever chose a zone in their preferences already has
 * the right dates, and a browser's zone that this server doesn't know would change nothing.
 */
export async function DatesInReaderTimeZone() {
    const [session, cookieStore] = await Promise.all([getSession(), cookies()]);
    const detected = cookieStore.get(TIME_ZONE_COOKIE)?.value;
    if (isTimeZone(session?.user.timeZone) || (detected && !isTimeZone(detected))) return null;
    return <RefreshInDetectedTimeZone />;
}
