import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { ApiError } from "@/lib/api/errors";
import { REQUEST_PATH_HEADER } from "@/lib/request-id";
import { type Locale, isLocale } from "./config";

// The language of the pages opened by a link of a message. Four are about one Person and written in that Person's language,
// from <html lang> to the errors of their actions; the others follow the reader. On all seven, a choice made in the
// language switcher is for that link alone.

/**
 * What the token of each page about one Person opens, read once per request: the language needs it before the page does. Each
 * service refuses a token that proves nothing.
 */
export const readResponseLink = cache(async (token: string) =>
    (await import("@/features/response-links/service")).getResponseLink(null, token),
);
export const readStopReminders = cache(async (token: string) =>
    (await import("@/features/stop-reminders/service")).getStopReminders(null, token),
);
export const readWhatsAppOptOut = cache(async (token: string) =>
    (await import("@/features/whatsapp/service")).getWhatsAppOptOut(null, token),
);
export const readWhatsAppAction = cache(async (token: string) =>
    (await import("@/features/notifications/service")).getWhatsAppAction(null, token),
);

type LanguageOfPerson = (token: string) => Promise<Locale | null>;

/** The pages opened by a link; `null`: in the reader's language */
const LINK_PAGES: Record<string, LanguageOfPerson | null> = {
    respond: async (token) => (await readResponseLink(token)).language,
    "stop-reminders": async (token) => (await readStopReminders(token)).language,
    "whatsapp-opt-out": async (token) => (await readWhatsAppOptOut(token)).language,
    "whatsapp-action": async (token) => {
        const view = await readWhatsAppAction(token);
        return view.type === "details" ? view.language : null;
    },
    consent: null,
    "consent-management": null,
    invitation: null,
};

/** The link page being requested, or acted on, if it is one. */
async function linkPage() {
    const [, page, token] = ((await headers()).get(REQUEST_PATH_HEADER) ?? "").split("/");
    if (!page || !token || !Object.hasOwn(LINK_PAGES, page)) return null;
    // Only a digest of the token is stored: the token itself is what lets anyone answer
    const digest = createHash("sha256").update(`${page}/${token}`).digest("hex").slice(0, 16);
    return { token, languageOfPerson: LINK_PAGES[page] ?? null, cookie: `link-locale-${digest}` };
}

/** The language chosen on this link page, on this browser; null elsewhere and before any choice. */
export async function languageChosenOnLinkPage(): Promise<Locale | null> {
    const page = await linkPage();
    const chosen = page && (await cookies()).get(page.cookie)?.value;
    return isLocale(chosen) ? chosen : null;
}

/** The language a link page is written in, before any preference of its reader; null: the reader's. */
export async function linkPageLanguage(): Promise<Locale | null> {
    const chosen = await languageChosenOnLinkPage();
    if (chosen) return chosen;
    const page = await linkPage();
    if (!page?.languageOfPerson) return null;
    try {
        return await page.languageOfPerson(page.token);
    } catch (error) {
        // The page says that the link opens nothing, to whoever is reading
        if (error instanceof ApiError) return null;
        throw error;
    }
}

/** Keeps the language chosen on a link page, for that link. Whether the request came from one. */
export async function chooseLinkPageLanguage(locale: Locale): Promise<boolean> {
    const page = await linkPage();
    if (page) (await cookies()).set(page.cookie, locale, { path: "/", maxAge: 60 * 60 * 24 * 30, sameSite: "lax", httpOnly: true });
    return page !== null;
}
