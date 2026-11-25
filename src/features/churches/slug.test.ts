import { describe, expect, it } from "vitest";
import { isReservedSlug, isValidSlug, suggestSlug } from "./slug";

describe("suggestSlug", () => {
    it("lowercases, strips accents and joins words with hyphens", () => {
        expect(suggestSlug("Igreja Adventista Central de São José")).toBe("igreja-adventista-central-de-sao-jose");
    });

    it("drops punctuation and collapses separators", () => {
        expect(suggestSlug("  IASD — Vila Nova (Sede) / 2  ")).toBe("iasd-vila-nova-sede-2");
    });

    it("cuts at 63 characters without a trailing hyphen", () => {
        const slug = suggestSlug(`${"a".repeat(62)} b`);
        expect(slug).toBe("a".repeat(62));
    });

    it("suggests nothing for a name without letters or digits", () => {
        expect(suggestSlug("— !")).toBe("");
    });
});

describe("isValidSlug", () => {
    it.each(["abc", "iasd-central", "a1-b2", "a".repeat(63)])("accepts %s", (slug) => {
        expect(isValidSlug(slug)).toBe(true);
    });

    it.each(["ab", "a".repeat(64), "Central", "são-josé", "-central", "central-", "cen--tral", "cen tral", "cen_tral"])(
        "rejects %s",
        (slug) => {
            expect(isValidSlug(slug)).toBe(false);
        },
    );
});

describe("isReservedSlug", () => {
    it.each(["api", "churches", "settings", "sign-in", "users"])("reserves %s", (slug) => {
        expect(isReservedSlug(slug)).toBe(true);
    });

    it("leaves Church names free", () => {
        expect(isReservedSlug("iasd-central")).toBe(false);
    });
});
