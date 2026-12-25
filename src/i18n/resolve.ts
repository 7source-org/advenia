import { type Locale, isLocale, matchLocale } from "./config";
import { isTimeZone } from "./time-zone";

// Effective language and time zone of a request, from the most specific source to the most general.
// A user preference of null means "follow the defaults" — so changing a default reaches everyone who never chose.

type LocaleSources = {
    /** Of a page opened by a link: the one chosen on it, else that of the Person it is about */
    linkLocale?: string | null;
    /** Signed-in user's preference (null = system default) */
    userLocale?: string | null;
    /** Default language of the Church of the URL, when the page is inside one the user can see */
    churchLocale?: string | null;
    /** Choice made in the language switcher before signing in */
    cookieLocale?: string | null;
    /** Browser's Accept-Language header */
    acceptLanguage?: string | null;
    /** APP_DEFAULT_LOCALE */
    fallback: Locale;
};

export function resolveLocale({ linkLocale, userLocale, churchLocale, cookieLocale, acceptLanguage, fallback }: LocaleSources): Locale {
    if (isLocale(linkLocale)) return linkLocale;
    if (isLocale(userLocale)) return userLocale;
    if (isLocale(churchLocale)) return churchLocale;
    if (isLocale(cookieLocale)) return cookieLocale;
    return matchLocale(acceptLanguage) ?? fallback;
}

type TimeZoneSources = {
    /** Signed-in user's preference (null = system default) */
    userTimeZone?: string | null;
    /** Zone detected in the browser (cookie set by TimeZoneDetector) */
    detectedTimeZone?: string | null;
    /** APP_DEFAULT_TIMEZONE */
    fallback: string;
};

export function resolveTimeZone({ userTimeZone, detectedTimeZone, fallback }: TimeZoneSources): string {
    if (isTimeZone(userTimeZone)) return userTimeZone;
    if (isTimeZone(detectedTimeZone)) return detectedTimeZone;
    return fallback;
}
