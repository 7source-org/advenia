import { describe, expect, it } from "vitest";
import { countryTimeZones, isCountry, listCountries, suggestTimeZone } from "./countries";

describe("isCountry", () => {
    it.each(["BR", "PT", "KE", "MX", "US"])("accepts %s", (code) => {
        expect(isCountry(code)).toBe(true);
    });

    it.each(["XX", "ZZ", "br", "BRA", "", 42])("rejects %s", (code) => {
        expect(isCountry(code)).toBe(false);
    });
});

describe("listCountries", () => {
    it("lists ISO 3166-1 alpha-2 codes, sorted, without duplicates", () => {
        const countries = listCountries();
        expect(countries).toContain("BR");
        expect(countries).toContain("KE");
        expect(countries).not.toContain("XX");
        expect([...countries].sort()).toEqual(countries);
        expect(new Set(countries).size).toBe(countries.length);
    });
});

describe("countryTimeZones", () => {
    it("gives the IANA zones of a country", () => {
        expect(countryTimeZones("PT")).toEqual(expect.arrayContaining(["Europe/Lisbon", "Atlantic/Azores"]));
        expect(countryTimeZones("KE")).toEqual(["Africa/Nairobi"]);
    });

    it("gives none for an unknown country", () => {
        expect(countryTimeZones("XX")).toEqual([]);
    });
});

describe("suggestTimeZone", () => {
    it("takes the only zone of a single-zone country", () => {
        expect(suggestTimeZone(countryTimeZones("KE"))).toBe("Africa/Nairobi");
    });

    it("prefers the browser's zone when it belongs to the country", () => {
        expect(suggestTimeZone(countryTimeZones("BR"), "America/Sao_Paulo")).toBe("America/Sao_Paulo");
    });

    it("suggests nothing for a multi-zone country without a matching browser zone", () => {
        expect(suggestTimeZone(countryTimeZones("BR"), "Europe/Lisbon")).toBeUndefined();
        expect(suggestTimeZone(countryTimeZones("BR"))).toBeUndefined();
    });
});
