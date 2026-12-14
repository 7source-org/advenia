import { getPreferences } from "@/features/preferences/service";
import type { Locale } from "@/i18n/config";
import { resolveLocale, resolveTimeZone } from "@/i18n/resolve";
import type { Actor } from "@/lib/auth";
import { env } from "@/lib/env";
import { drawPhrase, drawStandalone } from "./draw";
import { type Moment, momentAt } from "./moment";
import { PHRASES } from "./phrases";
import {
    type StandaloneVerse,
    WELCOME_SUBJECTS,
    type WelcomePhrase,
    type WelcomePhrases,
    type WelcomePhrasesQuery,
    type WelcomeSubject,
} from "./schemas";
import { TRANSLATIONS } from "./verses";

// The Welcome phrase of each subject at a moment. Public, and the same for everyone: who calls only settles the language
// and the time zone, when the caller does not name them.

type Display = { language: Locale; timeZone: string };

function phraseOf(subject: WelcomeSubject, language: Locale, moment: Moment): WelcomePhrase {
    const { text, emoji, passage } = drawPhrase(PHRASES[subject], subject, moment);
    const { abbreviation, verses } = TRANSLATIONS[language];
    const verse = verses[passage];
    return { subject, phrase: text[language], emoji, verse: verse.text, reference: verse.reference, translation: abbreviation };
}

/** The phrase of one subject at an instant, as a screen shows it. */
export function welcomePhraseAt(now: Date, subject: WelcomeSubject, { language, timeZone }: Display): WelcomePhrase {
    return phraseOf(subject, language, momentAt(now, timeZone));
}

/** The phrases of every subject at an instant and until when they last, as the API answers them. */
export function welcomePhrasesAt(now: Date, { language, timeZone }: Display): WelcomePhrases {
    const moment = momentAt(now, timeZone);
    return {
        language,
        validUntil: moment.endsAt,
        phrases: WELCOME_SUBJECTS.map((subject) => phraseOf(subject, language, moment)),
    };
}

/** Where a verse is and in which translation: "Mateus 11:28 (ARA)". */
export const fullReference = (reference: string, translation: string) => `${reference} (${translation})`;

/** The verse of a subject that a message or a sheet carries alone: always the same for the same `key`. */
export function standaloneVerse(subject: WelcomeSubject, key: string, language: Locale): StandaloneVerse {
    const { abbreviation, verses } = TRANSLATIONS[language];
    const { text, reference } = verses[drawStandalone(PHRASES[subject], subject, key).passage];
    return { text, reference: fullReference(reference, abbreviation) };
}

/**
 * The phrases of the moment for a client: in the language and time zone it names, else in the caller's preferences, else
 * in the language its device asks for (`Accept-Language`) and the Instance's defaults.
 */
export async function welcomePhrasesFor(
    caller: Actor | null,
    { language, timeZone }: WelcomePhrasesQuery,
    acceptLanguage: string | null,
    now: Date,
): Promise<WelcomePhrases> {
    const preferences = caller && !(language && timeZone) ? await getPreferences(caller) : null;
    return welcomePhrasesAt(now, {
        language: language ?? resolveLocale({ userLocale: preferences?.locale, acceptLanguage, fallback: env.APP_DEFAULT_LOCALE }),
        timeZone: timeZone ?? resolveTimeZone({ userTimeZone: preferences?.timeZone, fallback: env.APP_DEFAULT_TIMEZONE }),
    });
}
