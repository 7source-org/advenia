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
