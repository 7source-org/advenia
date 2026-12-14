import { describe, expect, it } from "vitest";
import { resolveLocale, resolveTimeZone } from "./resolve";
import { isTimeZone, listTimeZones } from "./time-zone";

describe("resolveLocale", () => {
    const fallback = "en" as const;

    it("prefers the user's preference over everything else", () => {
        expect(resolveLocale({ userLocale: "es-419", cookieLocale: "pt-BR", acceptLanguage: "pt-BR", fallback })).toBe("es-419");
    });

    it("follows the switcher cookie, then the browser, then the default", () => {
        expect(resolveLocale({ userLocale: null, cookieLocale: "pt-BR", acceptLanguage: "es-MX", fallback })).toBe("pt-BR");
        expect(resolveLocale({ userLocale: null, acceptLanguage: "es-MX", fallback })).toBe("es-419");
        expect(resolveLocale({ userLocale: null, acceptLanguage: "fr-FR", fallback: "pt-BR" })).toBe("pt-BR");
    });

    it("uses the current Church's default language for a person without a preference", () => {
        const sources = { cookieLocale: "en", acceptLanguage: "en-US", fallback } as const;
        expect(resolveLocale({ userLocale: null, churchLocale: "pt-BR", ...sources })).toBe("pt-BR");
        expect(resolveLocale({ userLocale: "es-419", churchLocale: "pt-BR", ...sources })).toBe("es-419");
    });

    it("falls back past an unsupported Church language", () => {
        expect(resolveLocale({ userLocale: null, churchLocale: "fr", fallback: "pt-BR" })).toBe("pt-BR");
    });

    it("ignores unsupported stored values", () => {
        expect(resolveLocale({ userLocale: "fr", cookieLocale: "xx", fallback })).toBe("en");
    });
});

describe("resolveTimeZone", () => {
    it("prefers the user's preference, then the detected zone, then the default", () => {
        expect(resolveTimeZone({ userTimeZone: "Asia/Tokyo", detectedTimeZone: "America/Sao_Paulo", fallback: "UTC" })).toBe("Asia/Tokyo");
        expect(resolveTimeZone({ userTimeZone: null, detectedTimeZone: "America/Sao_Paulo", fallback: "UTC" })).toBe("America/Sao_Paulo");
        expect(resolveTimeZone({ userTimeZone: null, fallback: "America/Mexico_City" })).toBe("America/Mexico_City");
    });

    it("ignores invalid zones (e.g. a tampered cookie)", () => {
        expect(resolveTimeZone({ userTimeZone: null, detectedTimeZone: "Mars/Olympus", fallback: "UTC" })).toBe("UTC");
    });
});

describe("time zones", () => {
    it("validates IANA names", () => {
        expect(isTimeZone("America/Sao_Paulo")).toBe(true);
        expect(isTimeZone("Mars/Olympus")).toBe(false);
        expect(isTimeZone("")).toBe(false);
    });

    it.each(["+03:00", "-0300", "+03"])("refuses the offset %s, which is no IANA name", (offset) => {
        expect(isTimeZone(offset)).toBe(false);
    });

    it("lists every zone including UTC, sorted", () => {
        const zones = listTimeZones();
        expect(zones).toContain("UTC");
        expect(zones).toContain("America/Sao_Paulo");
        expect(zones).toEqual([...zones].sort());
    });
});
