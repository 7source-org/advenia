import { describe, expect, it } from "vitest";
import { locales } from "@/i18n/config";
import { drawPhrase } from "./draw";
import { PHRASES, type Phrase } from "./phrases";
import { WELCOME_SUBJECTS } from "./schemas";
import { standaloneVerse, welcomePhraseAt, welcomePhrasesAt } from "./service";
import { TRANSLATIONS } from "./verses";

const SAO_PAULO = "America/Sao_Paulo"; // UTC-3, no clock changes
const NEW_YORK = "America/New_York";

/** The phrases of the moment in São Paulo at a local date and hour (in English, unless another language is given). */
const at = (local: string, language: (typeof locales)[number] = "en") =>
    welcomePhrasesAt(new Date(`${local}:00-03:00`), { language, timeZone: SAO_PAULO });

/** The kept phrases behind the eight served ones, recognised by their text. */
const drawn = (local: string): Phrase[] =>
    at(local).phrases.map(({ subject, phrase }) => PHRASES[subject].find(({ text }) => text.en === phrase)!);
const isSabbath = ({ when }: Phrase) => when.startsWith("sabbath");

/** The same local hour in consecutive weeks, from a given date. */
const weekly = (from: string, hour: string, weeks = 100) =>
    Array.from({ length: weeks }, (_, week) => {
        const date = new Date(`${from}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() + week * 7);
        return `${date.toISOString().slice(0, 10)}T${hour}`;
    });
const momentsOver = (locals: string[]) => new Set(locals.flatMap(drawn).map(({ when }) => when));

// 2026-12-14 is a Monday, 12-17 a Thursday, 12-18 a Friday, 12-19 a Sabbath and 12-20 a Sunday

describe("the parts of the day", () => {
    it.each([
        ["04:59", "the night before", "2026-12-15T08:00:00.000Z"],
        ["05:00", "the morning", "2026-12-15T15:00:00.000Z"],
        ["11:59", "the morning", "2026-12-15T15:00:00.000Z"],
        ["12:00", "the afternoon", "2026-12-15T21:00:00.000Z"],
        ["17:59", "the afternoon", "2026-12-15T21:00:00.000Z"],
        ["18:00", "the night", "2026-12-16T08:00:00.000Z"],
    ])("%s belongs to %s", (hour, _part, validUntil) => {
        expect(at(`2026-12-15T${hour}`).validUntil.toISOString()).toBe(validUntil);
    });

    it.each([
        ["04:59", ["any", "night"]],
        ["05:00", ["any", "morning"]],
        ["11:59", ["any", "morning"]],
        ["12:00", ["any", "afternoon"]],
        ["17:59", ["any", "afternoon"]],
        ["18:00", ["any", "night"]],
    ])("%s draws only phrases that suit it", (hour, moments) => {
        expect(momentsOver(weekly("2026-12-15", hour))).toEqual(new Set(moments));
    });

    it("end at the next change of part in UTC, on the Sabbath too", () => {
        expect(at("2026-12-19T17:59").validUntil.toISOString()).toBe("2026-12-19T21:00:00.000Z");
    });

    it.each([
        ["autumn", "2026-11-01T03:00:00Z", "2026-11-01T10:00:00.000Z"],
        ["spring", "2027-03-14T04:00:00Z", "2027-03-14T09:00:00.000Z"],
    ])("end at 05:00 local after a night when the clock changes in %s", (_season, now, validUntil) => {
        const phrases = welcomePhrasesAt(new Date(now), { language: "en", timeZone: NEW_YORK });
        expect(phrases.validUntil.toISOString()).toBe(validUntil);
    });

    it("depend on the time zone: one instant may belong to two of them", () => {
        const now = new Date("2026-12-15T13:00:00Z");
        const validUntil = (timeZone: string) => welcomePhrasesAt(now, { language: "en", timeZone }).validUntil.toISOString();

        expect(validUntil(SAO_PAULO)).toBe("2026-12-15T15:00:00.000Z"); // 10:00, morning
        expect(validUntil("Asia/Tokyo")).toBe("2026-12-15T20:00:00.000Z"); // 22:00, night
    });
});

describe("the Sabbath", () => {
    it.each([
        ["Friday 18:00", "2026-12-18", "18:00", ["sabbath", "sabbathNight"]],
        ["Saturday 02:00", "2026-12-19", "02:00", ["sabbath", "sabbathNight"]],
        ["Saturday 05:00", "2026-12-19", "05:00", ["sabbath", "sabbathMorning"]],
        ["Saturday 17:59", "2026-12-19", "17:59", ["sabbath", "sabbathAfternoon"]],
    ])("at %s draws only Sabbath phrases that suit the part", (_name, date, hour, moments) => {
        expect(momentsOver(weekly(date, hour))).toEqual(new Set(moments));
    });

    it.each([
        ["Friday 02:00, Thursday night", "2026-12-18", "02:00", ["any", "night"]],
        ["Friday 17:59", "2026-12-18", "17:59", ["any", "afternoon", "friday"]],
        ["Saturday 18:00", "2026-12-19", "18:00", ["any", "night"]],
        ["Sunday 02:00, Saturday night", "2026-12-20", "02:00", ["any", "night"]],
    ])("is not %s", (_name, date, hour, moments) => {
        expect(momentsOver(weekly(date, hour))).toEqual(new Set(moments));
    });
});

describe("the draw", () => {
    it("gives one phrase of each subject, whole", () => {
        const { language, phrases } = at("2026-12-15T10:00", "pt-BR");

        expect(language).toBe("pt-BR");
        expect(phrases.map(({ subject }) => subject)).toEqual([...WELCOME_SUBJECTS]);
        for (const phrase of phrases) {
            expect(phrase).toEqual({
                subject: expect.any(String),
                phrase: expect.stringMatching(/\S/),
                emoji: expect.stringMatching(/^\p{Extended_Pictographic}/u),
                verse: expect.stringMatching(/\S/),
                reference: expect.stringMatching(/ \d+:\d+(-\d+)?$/),
                translation: "ARA",
            });
        }
    });

    it("gives a screen the phrase of its subject that the API answers", () => {
        const now = new Date("2026-12-15T13:00:00Z");
        const display = { language: "es-419", timeZone: SAO_PAULO } as const;

        expect(WELCOME_SUBJECTS.map((subject) => welcomePhraseAt(now, subject, display))).toEqual(welcomePhrasesAt(now, display).phrases);
    });

    it("is the same on repeated calls and through a whole part of the day, midnight included", () => {
        const evening = at("2026-12-15T23:00");

        expect(at("2026-12-15T23:00")).toEqual(evening);
        expect(at("2026-12-16T02:00")).toEqual(evening);
        expect(at("2026-12-18T23:00")).toEqual(at("2026-12-19T02:00"));
    });

    it("is the same in every language, each with its translation", () => {
        for (const local of weekly("2026-12-15", "10:00", 10)) {
            const [first, ...others] = locales.map((locale) =>
                at(local, locale).phrases.map(({ subject, phrase }) => PHRASES[subject].find(({ text }) => text[locale] === phrase)!.code),
            );
            for (const codes of others) expect(codes).toEqual(first);
        }
        expect(locales.map((locale) => at("2026-12-15T10:00", locale).phrases[0]!.translation)).toEqual(["KJV", "ARA", "RVR1960"]);
    });

    it("changes from one day, part of the day and subject to another", () => {
        const days = weekly("2026-12-15", "10:00", 30);
        const codes = days.map((day) => drawn(day).map(({ code }) => code));

        expect(new Set(codes.map(([home]) => home)).size).toBeGreaterThan(5);
        // Subjects of equal lists do not move together
        const positions = days.map((day) => drawn(day).map(({ code }) => Number(code.slice(1))));
        expect(positions.some(([home, , schedules]) => home !== schedules)).toBe(true);
    });

    it.each([
        ["morning", "2026-12-14", "10:00", ["morning"]],
        ["afternoon", "2026-12-14", "15:00", ["afternoon"]],
        ["night", "2026-12-14", "20:00", ["night"]],
        ["Friday morning", "2026-12-18", "10:00", ["morning", "friday"]],
    ])("ties about half of the draws to the %s", (_name, date, hour, tied) => {
        const phrases = weekly(date, hour, 250).flatMap(drawn);
        const share = phrases.filter(({ when }) => tied.includes(when)).length / phrases.length;

        expect(phrases.filter(isSabbath)).toEqual([]);
        expect(share).toBeGreaterThan(0.45);
        expect(share).toBeLessThan(0.55);
    });

    it("draws both the Friday and the morning phrases on a Friday morning", () => {
        expect(momentsOver(weekly("2026-12-18", "10:00"))).toEqual(new Set(["any", "morning", "friday"]));
    });

    // Below the service, the only one: the kept lists always have phrases tied to each moment, so no instant gets here
    it("picks among the phrases for any moment when none is tied to it", () => {
        const general = PHRASES.home.filter(({ when }) => when === "any");
        const days = Array.from({ length: 60 }, (_, day) => new Date(Date.UTC(2026, 11, 1 + day)).toISOString().slice(0, 10));
        const picked = days.map((date) => drawPhrase(general, "home", { date, part: "night", period: "weekday" }));

        expect(new Set(picked.map(({ code }) => code)).size).toBeGreaterThan(general.length / 2);
    });
});

describe("the verse of a message or a sheet", () => {
    const keys = Array.from({ length: 300 }, (_, index) => `notification-${index}`);

    it.each(["schedules", "swaps", "services"] as const)("is any of those of %s that stand alone, and no other", (subject) => {
        const drawn = new Set(keys.map((key) => standaloneVerse(subject, key, "en").text));
        const standing = PHRASES[subject].filter(({ standsAlone }) => standsAlone);

        expect(drawn).toEqual(new Set(standing.map(({ passage }) => TRANSLATIONS.en.verses[passage].text)));
    });

    it("is the same for the same key, in the translation of each language, its reference with the abbreviation", () => {
        for (const key of keys.slice(0, 20)) {
            const passages = locales.map((language) => {
                const verse = standaloneVerse("swaps", key, language);
                expect(standaloneVerse("swaps", key, language)).toEqual(verse);
                const { abbreviation, verses } = TRANSLATIONS[language];
                const [passage, { reference }] = Object.entries(verses).find(([, { text }]) => text === verse.text)!;
                expect(verse.reference).toBe(`${reference} (${abbreviation})`);
                return passage;
            });
            expect(new Set(passages).size).toBe(1);
        }
    });
});
