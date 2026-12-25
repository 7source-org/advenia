import { cookies } from "next/headers";
import { LOCALE_COOKIE, type Locale, isLocale } from "@/i18n/config";
import { languageChosenOnLinkPage } from "@/i18n/link-pages";
import { getSession } from "@/lib/auth";

/**
 * The language to ask a Privacy notice in on a Consent page: the one chosen on it, else the browser's when the account signed
 * in has none. Undefined: the service takes the account's, what the browser accepts or the Church's.
 */
export async function noticeLanguage(): Promise<Locale | undefined> {
    const [chosen, session, cookieStore] = await Promise.all([languageChosenOnLinkPage(), getSession(), cookies()]);
    if (chosen) return chosen;
    const browser = cookieStore.get(LOCALE_COOKIE)?.value;
    return !isLocale(session?.user.locale) && isLocale(browser) ? browser : undefined;
}
