import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { callingCodeOf, formatPhone, normalizePhone } from "./phone";

describe("normalizePhone", () => {
    it("normalises an international number to E.164 whatever the default country", () => {
        expect(normalizePhone("+55 (11) 98888-7777")).toBe("+5511988887777");
        expect(normalizePhone("+254 712 345 678", "BR")).toBe("+254712345678");
    });

    it("reads a number without its prefix as one of the default country", () => {
        expect(normalizePhone("(11) 98888-7777", "BR")).toBe("+5511988887777");
        expect(normalizePhone("0712 345678", "KE")).toBe("+254712345678");
    });

    it("refuses what isn't a valid number", () => {
        expect(normalizePhone("123", "BR")).toBeNull();
        expect(normalizePhone("+55 11 1234", "BR")).toBeNull();
        expect(normalizePhone("not a phone", "BR")).toBeNull();
        expect(normalizePhone("98888-7777")).toBeNull();
    });
});

describe("formatPhone", () => {
    it("shows national for the Church's country and international otherwise", () => {
        expect(formatPhone("+5511988887777", "BR")).toBe("(11) 98888-7777");
        expect(formatPhone("+5511988887777", "US")).toBe("+55 11 98888 7777");
    });
});

describe("callingCodeOf", () => {
    it("gives the country's prefix", () => {
        expect(callingCodeOf("BR")).toBe("+55");
        expect(callingCodeOf("ZZ")).toBe("");
    });
});

describe("phone properties", () => {
    const sampleNumbers = [
        { raw: "(11) 98888-7777", country: "BR" },
        { raw: "+55 21 97777-6666", country: "BR" },
        { raw: "(202) 555-0143", country: "US" },
        { raw: "+44 20 7946 0958", country: "GB" },
        { raw: "0712 345678", country: "KE" },
    ] as const;

    it("never throws for arbitrary inputs and always returns strict E.164 when valid", () => {
        fc.assert(
            fc.property(fc.string({ maxLength: 60 }), fc.option(fc.string({ maxLength: 5 }), { nil: undefined }), (raw, country) => {
                const normalized = normalizePhone(raw, country);
                const validOrNull = normalized === null || (/^\+\d{4,15}$/.test(normalized) && normalizePhone(normalized) === normalized);
                expect(validOrNull).toBe(true);
            }),
            { numRuns: 100 },
        );
    });

    it("round-trips formatPhone back through normalizePhone for any church country", () => {
        fc.assert(
            fc.property(fc.constantFrom(...sampleNumbers), fc.constantFrom("BR", "US", "GB", "KE", "PT", "AR"), (sample, churchCountry) => {
                const e164 = normalizePhone(sample.raw, sample.country)!;
                const formatted = formatPhone(e164, churchCountry);
                expect(normalizePhone(formatted, churchCountry)).toBe(e164);
            }),
            { numRuns: 50 },
        );
    });

    it("returns either empty or +digits from callingCodeOf for any country string", () => {
        fc.assert(
            fc.property(fc.string({ maxLength: 8 }), (country) => {
                const code = callingCodeOf(country);
                expect(code === "" || /^\+\d+$/.test(code)).toBe(true);
            }),
            { numRuns: 100 },
        );
    });
});
