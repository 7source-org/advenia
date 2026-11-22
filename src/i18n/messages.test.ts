import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import { locales } from "./config";

type Messages = { [key: string]: string | Messages };

function flatten(messages: Messages, prefix = ""): Record<string, string> {
    return Object.entries(messages).reduce<Record<string, string>>((acc, [key, value]) => {
        const path = prefix ? `${prefix}.${key}` : key;
        return typeof value === "string" ? { ...acc, [path]: value } : { ...acc, ...flatten(value, path) };
    }, {});
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const reference = flatten(en);

describe.each(locales.filter((locale) => locale !== "en"))("messages/%s.json", (locale) => {
    it("has exactly the same keys and placeholders as en.json", async () => {
        const translated = flatten((await import(`../../messages/${locale}.json`)).default);

        expect(Object.keys(translated).sort()).toEqual(Object.keys(reference).sort());
        const placeholderMismatches = Object.entries(reference)
            .filter(([key, text]) => placeholders(translated[key] ?? "").join() !== placeholders(text).join())
            .map(([key]) => key);
        expect(placeholderMismatches).toEqual([]);
    });
});
