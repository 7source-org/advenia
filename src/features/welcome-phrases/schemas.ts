import { z } from "zod";
import { locales } from "@/i18n/config";
import { timeZoneSchema } from "@/i18n/time-zone-schema";

// Contract of the Welcome phrases: the phrase of the moment of each subject, with its Bible verse. Public: the
// sign-in screen shows one before anyone signs in, and it holds nothing about people.

/** What a screen is about; each screen of the app declares its own. */
export const WELCOME_SUBJECTS = ["home", "access", "schedules", "services", "ministries", "people", "swaps", "administration"] as const;

export type WelcomeSubject = (typeof WELCOME_SUBJECTS)[number];

export const welcomePhrasesQuery = z.object({
    language: z.enum(locales).optional().meta({ description: "Language the client displays", example: "pt-BR" }),
    timeZone: timeZoneSchema.optional().meta({ description: "IANA time zone the client displays", example: "America/Sao_Paulo" }),
});

export type WelcomePhrasesQuery = z.infer<typeof welcomePhrasesQuery>;

export const welcomePhraseSchema = z
    .object({
        subject: z.enum(WELCOME_SUBJECTS).meta({ description: "What the screens that show it are about" }),
        phrase: z
            .string()
            .meta({ description: "The phrase, without its emoji", example: "Que bom ter você aqui. Pode chegar sem pressa." }),
        emoji: z.string().meta({ description: "Decorates the end of the phrase; screen readers should skip it", example: "☕" }),
        verse: z.string().meta({
            description: "The Bible verse, quoted from `translation`",
            example: "Vinde a mim, todos os que estais cansados e sobrecarregados, e eu vos aliviarei.",
        }),
        reference: z.string().meta({ description: "Where the verse is, written in the language", example: "Mateus 11:28" }),
        translation: z.string().meta({
            description: 'Abbreviation of the Bible translation, shown after the reference: "Mateus 11:28 (ARA)"',
            example: "ARA",
        }),
    })
    .meta({ id: "WelcomePhrase" });

export type WelcomePhrase = z.infer<typeof welcomePhraseSchema>;

export const welcomePhrasesSchema = z
    .object({
        language: z.enum(locales).meta({ description: "The language used" }),
        validUntil: z.date().meta({
            description: "When the next part of the day begins in the time zone used; ask again from then on",
        }),
        phrases: z.array(welcomePhraseSchema).length(WELCOME_SUBJECTS.length).meta({ description: "One for each subject" }),
    })
    .meta({ id: "WelcomePhrases" });

export type WelcomePhrases = z.infer<typeof welcomePhrasesSchema>;

/** A verse that messages and sheets carry without a phrase, its reference ending in the translation: "Mateus 11:28 (ARA)". */
export type StandaloneVerse = { text: string; reference: string };
