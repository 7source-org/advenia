import { describe, expect, it } from "vitest";
import { locales } from "./config";
import { formatterFor } from "./formats";

const at = new Date("2026-04-03T09:05:00Z");

describe("the three date formats", () => {
    it.each([
        ["en", "Apr 3, 2026", "Apr 3, 2026, 9:05 AM", "April 3, 2026"],
        ["pt-BR", "3 de abr. de 2026", "3 de abr. de 2026, 09:05", "3 de abril de 2026"],
        ["es-419", "3 abr 2026", "3 abr 2026, 9:05 a.m.", "3 de abril de 2026"],
    ] as const)("write April 3 with the month in letters in %s", (locale, table, tableTime, text) => {
        const format = formatterFor(locale, "UTC");
        // CLDR puts a narrow no-break space before "AM"
        const written = (name: "table" | "tableTime" | "text") => format.dateTime(at, name).replace(/\s/g, " ");

        expect([written("table"), written("tableTime"), written("text")]).toEqual([table, tableTime, text]);
    });

    it.each(locales)("take a weekday, and leave the year to a heading that states it, in %s", (locale) => {
        const written = formatterFor(locale, "UTC").dateTime(at, "text", { weekday: "long", year: undefined });

        expect(written).toMatch(
            { en: /^Friday, April 3$/, "pt-BR": /^sexta-feira, 3 de abril$/, "es-419": /^viernes, 3 de abril$/ }[locale],
        );
    });
});
