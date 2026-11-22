import { describe, expect, it } from "vitest";
import { matchLocale } from "./config";

describe("matchLocale", () => {
    it("prefers an exact match", () => {
        expect(matchLocale("pt-BR,pt;q=0.9,en;q=0.8")).toBe("pt-BR");
    });

    it("falls back to the same language", () => {
        expect(matchLocale("pt-PT")).toBe("pt-BR");
        expect(matchLocale("es-MX,es;q=0.9")).toBe("es-419");
        expect(matchLocale("en-GB")).toBe("en");
    });

    it("respects quality weights", () => {
        expect(matchLocale("fr;q=0.9,es;q=0.8,pt;q=0.95")).toBe("pt-BR");
    });

    it("returns undefined for unsupported or missing languages", () => {
        expect(matchLocale("fr-FR,de;q=0.9")).toBeUndefined();
        expect(matchLocale(null)).toBeUndefined();
        expect(matchLocale("*")).toBeUndefined();
    });
});
