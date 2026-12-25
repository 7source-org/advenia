"use server";

import { cookies } from "next/headers";
import { updatePreferences } from "@/features/preferences/service";
import { runAction } from "@/lib/action";
import { getSession, sessionActor } from "@/lib/auth";
import { LOCALE_COOKIE, isLocale } from "./config";
import { chooseLinkPageLanguage } from "./link-pages";

/**
 * Language switcher: saves the choice in the user's profile when signed in (follows them to any device)
 * and always in a cookie (keeps it on sign-in/sign-up pages). An action that writes a cookie answers with the whole page
 * rendered again, in the new language: the browser asks for nothing more. On a page opened by a link the choice is that page's:
 * the account signed in there may be someone else's.
 */
export async function setLocaleAction(locale: string) {
    return runAction(async () => {
        if (!isLocale(locale)) return;

        const session = await getSession();
        if ((await chooseLinkPageLanguage(locale)) && session) return;
        if (session) await updatePreferences(sessionActor(session.user), { locale });

        (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    });
}
