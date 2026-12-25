import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { formatterFor } from "@/i18n/formats";
import en from "../../../messages/en.json";
import pt from "../../../messages/pt-BR.json";
import { describeServiceTime, describeUnavailability } from "./describe-unavailability";

const t = createTranslator({ locale: "en", messages: en, namespace: "Unavailability" }) as never;
const format = formatterFor("en", "America/Sao_Paulo") as never;
const during2028 = new Date("2028-12-27T12:00:00Z");

const days = (startDate: string, endDate: string | null = null) =>
    ({ kind: "dates", startDate, endDate, weekday: null, startTime: null, endTime: null }) as const;
const wednesdays = (endDate: string | null) =>
    ({ kind: "weekly", startDate: "2027-05-01", endDate, weekday: 3, startTime: null, endTime: null }) as const;

describe("the year of an Unavailability", () => {
    it.each([
        ["a period within this year", days("2028-12-01", "2028-12-03"), "From December 1 to December 3 · All day"],
        ["a period into the next year", days("2028-12-28", "2029-01-03"), "From December 28, 2028 to January 3, 2029 · All day"],
        ["a day of this year", days("2028-12-28"), "Thursday, December 28 · All day"],
        ["a day of another year", days("2029-01-03"), "Wednesday, January 3, 2029 · All day"],
        ["a weekday until this year", wednesdays("2028-12-31"), "Every Wednesday until December 31 · All day"],
        ["a weekday until another year", wednesdays("2029-12-31"), "Every Wednesday until December 31, 2029 · All day"],
        ["a weekday with no end", wednesdays(null), "Every Wednesday · All day"],
    ])("%s", (_, unavailability, text) => {
        expect(describeUnavailability(format, t, unavailability, during2028)).toBe(text);
    });

    it("always shows when it is not told what year it is, as in an export", () => {
        expect(describeUnavailability(format, t, days("2028-12-01", "2028-12-03"))).toBe(
            "From December 1, 2028 to December 3, 2028 · All day",
        );
    });

    it("goes by the reader's own year on New Year's Eve", () => {
        // 23:00 of December 31 in São Paulo
        const eve = new Date("2029-01-01T02:00:00Z");
        expect(describeUnavailability(format, t, days("2028-12-31"), eve)).toBe("Sunday, December 31 · All day");
    });

    it("is written as the language writes it", () => {
        const portuguese = createTranslator({ locale: "pt-BR", messages: pt, namespace: "Unavailability" }) as never;
        expect(
            describeUnavailability(formatterFor("pt-BR", "UTC") as never, portuguese, days("2028-12-28", "2029-01-03"), during2028),
        ).toBe("De 28 de dezembro de 2028 a 3 de janeiro de 2029 · Dia inteiro");
    });

    it("shows in the date of an affected Service too", () => {
        const service = { localDate: "2029-01-06", startTime: "09:00", endTime: "10:30" };
        expect(describeServiceTime(format, t, service, during2028)).toMatch(/^Saturday, January 6, 2029 · /);
    });
});
