import { describe, expect, it } from "vitest";
import { locales } from "@/i18n/config";
import { PHRASES, type Phrase } from "./phrases";
import { WELCOME_SUBJECTS } from "./schemas";
import { TRANSLATIONS } from "./verses";

// The rules of form of the texts (README.md). Whether a verse matches its source is left to whoever changes it.

const all = WELCOME_SUBJECTS.flatMap((subject) => PHRASES[subject].map((phrase) => ({ subject, ...phrase })));
const translations = locales.map((locale) => ({ locale, ...TRANSLATIONS[locale] }));
const verses = translations.flatMap(({ abbreviation, verses }) =>
    Object.entries(verses).map(([passage, verse]) => ({ name: `${abbreviation} ${passage}`, ...verse })),
);
const repeated = (values: string[]) => values.filter((value, index) => values.indexOf(value) !== index);

describe("the Welcome phrases", () => {
    it("exist in every language", () => {
        const missing = all.flatMap(({ code, text }) =>
            locales.filter((locale) => !text[locale]?.trim()).map((locale) => `${code} ${locale}`),
        );
        expect(missing).toEqual([]);
    });

    it("have at most 70 characters, no exclamation mark and no emoji in the text", () => {
        const wrong = all.flatMap(({ code, text }) =>
            locales
                .filter((locale) => {
                    const phrase = text[locale];
                    return [...phrase].length > 70 || /[!¡]|\p{Extended_Pictographic}/u.test(phrase) || phrase !== phrase.trim();
                })
                .map((locale) => `${code} ${locale}`),
        );
        expect(wrong).toEqual([]);
    });

    it("have one emoji each, apart from the text", () => {
        const segments = new Intl.Segmenter("en", { granularity: "grapheme" });
        const wrong = all.filter(({ emoji }) => [...segments.segment(emoji)].length !== 1 || !/^\p{Extended_Pictographic}/u.test(emoji));
        expect(wrong.map(({ code }) => code)).toEqual([]);
    });

    it("never repeat a code", () => {
        expect(repeated(all.map(({ code }) => code))).toEqual([]);
    });

    it.each(WELCOME_SUBJECTS)("never repeat an emoji or a verse within %s", (subject) => {
        expect(repeated(PHRASES[subject].map(({ emoji }) => emoji))).toEqual([]);
        expect(repeated(PHRASES[subject].map(({ passage }) => passage))).toEqual([]);
    });

    it.each(WELCOME_SUBJECTS)("reach the minimum of %s for every moment", (subject) => {
        const daily = subject === "home" || subject === "schedules";
        const count = (...moments: Phrase["moment"][]) => PHRASES[subject].filter(({ moment }) => moments.includes(moment)).length;

        expect(count("any")).toBeGreaterThanOrEqual(daily ? 12 : 6);
        expect(count("morning")).toBeGreaterThanOrEqual(2);
        expect(count("afternoon")).toBeGreaterThanOrEqual(2);
        expect(count("night")).toBeGreaterThanOrEqual(2);
        expect(count("sabbath", "sabbathNight", "sabbathMorning", "sabbathAfternoon")).toBeGreaterThanOrEqual(daily ? 6 : 3);
        // No part of the Sabbath is left without one
        expect(count("sabbath", "sabbathNight")).toBeGreaterThanOrEqual(1);
        expect(count("sabbath", "sabbathMorning")).toBeGreaterThanOrEqual(1);
        expect(count("sabbath", "sabbathAfternoon")).toBeGreaterThanOrEqual(1);
    });

    it("leave enough verses that stand alone to the messages and sheets, none of them tied to a moment", () => {
        const standingAlone = (subject: (typeof WELCOME_SUBJECTS)[number]) => PHRASES[subject].filter(({ standsAlone }) => standsAlone);

        expect(standingAlone("schedules").length).toBeGreaterThanOrEqual(8);
        expect(standingAlone("swaps").length).toBeGreaterThanOrEqual(5);
        expect(standingAlone("services").length).toBeGreaterThanOrEqual(5);
        expect(all.filter(({ standsAlone, moment }) => standsAlone && moment !== "any").map(({ code }) => code)).toEqual([]);
    });
});

describe("the verses", () => {
    it.each(translations)("$abbreviation has every passage the phrases quote and no other", ({ verses }) => {
        expect(Object.keys(verses).toSorted()).toEqual([...new Set(all.map(({ passage }) => passage))].toSorted());
    });

    it("have at most 160 characters, no stray spaces, a capital at the start and punctuation at the end", () => {
        const wrong = verses.filter(
            ({ text }) =>
                [...text].length > 160 ||
                text !== text.trim().replace(/\s+/g, " ") ||
                !/^[¿¡"“‘«(]*\p{Lu}/u.test(text) ||
                !/[.!?]["”’»)]*$/.test(text),
        );
        expect(wrong.map(({ name }) => name)).toEqual([]);
    });

    it("have a written reference to the passage they are kept under", () => {
        const wrong = verses.filter(({ name, reference }) => {
            const [, chapter, numbers] = name.split(" ")[1]!.split(".");
            return !reference.endsWith(` ${chapter}:${numbers}`);
        });
        expect(wrong.map(({ name }) => name)).toEqual([]);
    });

    it.each(translations)("$abbreviation quotes at most 250 verses, half of what ARA and Reina-Valera 1960 allow", ({ verses }) => {
        // A range counts each of its verses: "6:24-26" is three
        const quoted = Object.keys(verses).map((passage) => {
            const [first, last = first] = passage.split(".")[2]!.split("-").map(Number);
            return last! - first! + 1;
        });
        expect(Math.min(...quoted)).toBeGreaterThanOrEqual(1);
        expect(quoted.reduce((total, count) => total + count, 0)).toBeLessThanOrEqual(250);
    });

    it.each(translations)("$abbreviation carries its credit, without implying a permission nobody asked for", ({ credit }) => {
        expect(credit).not.toBe("");
        expect(credit).not.toMatch(/permi/i);
    });
});
