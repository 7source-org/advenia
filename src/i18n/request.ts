import { getRequestConfig } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { getSession } from "@/lib/auth";
import { env } from "@/lib/env";
import { LOCALE_COOKIE } from "./config";
import { resolveLocale, resolveTimeZone } from "./resolve";
import { TIME_ZONE_COOKIE } from "./time-zone";

// Language and time zone of each request (no locale prefix in URLs). Resolution order in ./resolve.ts:
// user preference → switcher cookie / detected zone → browser language → APP_DEFAULT_*.
export default getRequestConfig(async () => {
    const [session, cookieStore, headerStore] = await Promise.all([getSession(), cookies(), headers()]);

    const locale = resolveLocale({
        userLocale: session?.user.locale,
        cookieLocale: cookieStore.get(LOCALE_COOKIE)?.value,
        acceptLanguage: headerStore.get("accept-language"),
        fallback: env.APP_DEFAULT_LOCALE,
    });

    return {
        locale,
        // Same zone on server and client: dates render identically and hydration doesn't mismatch
        timeZone: resolveTimeZone({
            userTimeZone: session?.user.timeZone,
            detectedTimeZone: cookieStore.get(TIME_ZONE_COOKIE)?.value,
            fallback: env.APP_DEFAULT_TIMEZONE,
        }),
        // Same "now" on server and client render (relative times, clocks) — avoids hydration mismatches
        now: new Date(),
        messages: (await import(`../../messages/${locale}.json`)).default,
    };
});
