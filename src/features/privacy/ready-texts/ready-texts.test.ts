import { describe, expect, it } from "vitest";
import { locales } from "@/i18n/config";
import { noticeTextLength, sanitizeNoticeHtml } from "../notice-html";
import { NOTICE_TEXT_MAX_LENGTH } from "../schemas";
import { readyTextFor, readyTextSources } from ".";

describe("the shipped ready texts", () => {
    it("include a generic text in every shipped language", () => {
        for (const locale of locales) {
            expect(readyTextSources.some((source) => source.country === null && source.locale === locale)).toBe(true);
        }
    });

    it("are one per (id, locale) and (country, locale)", () => {
        const keys = readyTextSources.map(({ id, locale }) => `${id}/${locale}`);
        const places = readyTextSources.map(({ country, locale }) => `${country}/${locale}`);
        expect(new Set(keys).size).toBe(keys.length);
        expect(new Set(places).size).toBe(places.length);
    });

    it("keep within the notice's allowlist and length limit, every placeholder filled", () => {
        for (const source of readyTextSources) {
            const church = { name: "Igreja <Central>", country: source.country ?? "US", defaultLanguage: source.locale };
            for (const months of [6, null]) {
                const { html } = readyTextFor(church, months);
                expect(sanitizeNoticeHtml(html)).toBe(html);
                expect(noticeTextLength(html)).toBeLessThanOrEqual(NOTICE_TEXT_MAX_LENGTH);
                expect(html).not.toMatch(/\{\{|\}\}/);
                expect(html).toContain("Igreja &lt;Central&gt;");
            }
        }
    });
});
