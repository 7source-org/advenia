import { getPreferences } from "@/features/preferences/service";
import type { Locale } from "@/i18n/config";
import { resolveLocale, resolveTimeZone } from "@/i18n/resolve";
import type { Actor } from "@/lib/auth";
import { env } from "@/lib/env";
import { drawPhrase } from "./draw";
import { momentAt } from "./moment";
import { PHRASES } from "./phrases";
import { WELCOME_SUBJECTS, type WelcomePhrases, type WelcomePhrasesQuery } from "./schemas";
import { TRANSLATIONS } from "./verses";

// The Welcome phrase of each subject at a moment. Public, and the same for everyone: who calls only settles the language
// and the time zone, when the caller does not name them.

/** The phrases of the moment in a language and time zone, as the screens show them and the API answers them. */
export function welcomePhrases({ language, timeZone }: { language: Locale; timeZone: string }, now: Date): WelcomePhrases {
    const { endsAt, ...moment } = momentAt(now, timeZone);
    const { abbreviation, verses } = TRANSLATIONS[language];

    return {
        language,
        validUntil: endsAt,
        phrases: WELCOME_SUBJECTS.map((subject) => {
            const { text, emoji, passage } = drawPhrase(PHRASES[subject], subject, moment);
            const verse = verses[passage];
            return { subject, phrase: text[language], emoji, verse: verse.text, reference: verse.reference, translation: abbreviation };
        }),
    };
}

/**
 * The phrases of the moment for a client: in the language and time zone it names, else in the caller's preferences, else
 * in the language its device asks for (`Accept-Language`) and the Instance's defaults.
 */
export async function getWelcomePhrases(
    caller: Actor | null,
    { language, timeZone }: WelcomePhrasesQuery,
    acceptLanguage: string | null,
    now: Date,
): Promise<WelcomePhrases> {
    const preferences = caller && !(language && timeZone) ? await getPreferences(caller) : null;
    return welcomePhrases(
        {
            language: language ?? resolveLocale({ userLocale: preferences?.locale, acceptLanguage, fallback: env.APP_DEFAULT_LOCALE }),
            timeZone: timeZone ?? resolveTimeZone({ userTimeZone: preferences?.timeZone, fallback: env.APP_DEFAULT_TIMEZONE }),
        },
        now,
    );
}
