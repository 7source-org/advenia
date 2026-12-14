import type { Locale } from "@/i18n/config";
import ara from "./ara.json";
import kjv from "./kjv.json";
import rvr1960 from "./rvr1960.json";

// The Bible translation of each language. Quotations that belong to their holders, outside Apache-2.0: NOTICE.md.
// Loaded only on the server.

/** A quoted passage, as `MAT.11.28`: the same excerpt in the whole app, in every translation. */
export type Passage = keyof typeof ara.verses;

type Translation = {
    abbreviation: string;
    /** Full credit, kept in the repository only: the app and the API show the abbreviation */
    credit: string;
    verses: Record<Passage, { reference: string; text: string }>;
};

export const TRANSLATIONS: Record<Locale, Translation> = { "pt-BR": ara, en: kjv, "es-419": rvr1960 };
