import { PHRASES } from "@/features/welcome-phrases/phrases";
import { WELCOME_SUBJECTS } from "@/features/welcome-phrases/schemas";
import { TRANSLATIONS } from "@/features/welcome-phrases/verses";
import type { Locale } from "@/i18n/config";

/** The Bible verses of the app a text quotes, each with its reference and the subjects it may stand alone for. */
export function versesIn(text: string, language: Locale) {
    const { abbreviation, verses } = TRANSLATIONS[language];
    return Object.entries(verses)
        .filter(([, verse]) => text.includes(verse.text))
        .map(([passage, verse]) => ({
            text: verse.text,
            reference: `${verse.reference} (${abbreviation})`,
            subjects: WELCOME_SUBJECTS.filter((subject) =>
                PHRASES[subject].some((phrase) => phrase.standsAlone && phrase.passage === passage),
            ),
        }));
}
