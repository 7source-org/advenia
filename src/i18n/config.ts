// Supported languages. To add one: create messages/<locale>.json (same keys as en.json)
// and add it here with its display name.
export const locales = ["en", "pt-BR", "es-419"] as const;

export type Locale = (typeof locales)[number];

// The default language is configurable: APP_DEFAULT_LOCALE (src/lib/env.ts).

/** Cookie that stores the language chosen in the language switcher. */
export const LOCALE_COOKIE = "locale";

/** Each language's name written in the language itself (used by the switcher). */
export const localeNames: Record<Locale, string> = {
    en: "English",
    "pt-BR": "Português (Brasil)",
    "es-419": "Español (Latinoamérica)",
};

export function isLocale(value: unknown): value is Locale {
    return locales.includes(value as Locale);
}

/**
 * Picks the best supported locale from an Accept-Language header.
 * Exact match first ("pt-BR"), then same language ("pt-PT" → "pt-BR", "es-MX" → "es-419").
 */
export function matchLocale(acceptLanguage: string | null | undefined): Locale | undefined {
    const requested = (acceptLanguage ?? "")
        .split(",")
        .map((part) => {
            const [tag, q] = part.trim().split(";q=");
            return { tag: tag.toLowerCase(), q: q ? Number(q) : 1 };
        })
        .filter(({ tag }) => tag && tag !== "*")
        .sort((a, b) => b.q - a.q);

    for (const { tag } of requested) {
        const exact = locales.find((locale) => locale.toLowerCase() === tag);
        if (exact) return exact;
        const sameLanguage = locales.find((locale) => locale.split("-")[0].toLowerCase() === tag.split("-")[0]);
        if (sameLanguage) return sameLanguage;
    }
    return undefined;
}
