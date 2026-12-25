import { getRequestConfig } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { resolveChurchContext } from "@/features/churches/service";
import { churchSlugOfPath } from "@/features/churches/slug";
import { ApiError } from "@/lib/api/errors";
import { type Session, getSession, sessionActor } from "@/lib/auth";
import { env } from "@/lib/env";
import { REQUEST_PATH_HEADER } from "@/lib/request-id";
import { formats } from "./formats";
import { LOCALE_COOKIE, isLocale } from "./config";
import { linkPageLanguage } from "./link-pages";
import { resolveLocale, resolveTimeZone } from "./resolve";
import { TIME_ZONE_COOKIE } from "./time-zone";
import { messagesFor } from "./messages";

/** Default language of the Church of the page's path, when the user can see that Church (null: none). */
async function churchLanguage(session: Session, path: string | null): Promise<string | null> {
    const slug = churchSlugOfPath(path ?? "");
    if (!slug) return null;
    try {
        return (await resolveChurchContext(sessionActor(session.user, session.session.id), { slug })).church.defaultLanguage;
    } catch (error) {
        // A Church out of reach renders the 404 page, in the language the person would get outside any Church
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
    }
}

// Language and time zone of each request (no locale prefix in URLs). Resolution order in ./resolve.ts:
// a link page's own language (./link-pages.ts) → user preference → current Church's default language → switcher cookie / detected zone → browser language →
// APP_DEFAULT_*.
export default getRequestConfig(async () => {
    const [session, cookieStore, headerStore, linkLocale] = await Promise.all([getSession(), cookies(), headers(), linkPageLanguage()]);

    const locale = resolveLocale({
        linkLocale,
        userLocale: session?.user.locale,
        // Looked up only when it can matter: a signed-in person without a language preference
        churchLocale:
            session && !isLocale(session.user.locale) ? await churchLanguage(session, headerStore.get(REQUEST_PATH_HEADER)) : null,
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
        formats,
        messages: await messagesFor(locale),
    };
});
