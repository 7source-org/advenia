// Countries (ISO 3166-1 alpha-2) and their IANA time zones, straight from the runtime's Intl data (CLDR): no list to
// maintain. Country names are shown with Intl.DisplayNames in the reader's language.

type LocaleWithTimeZones = Intl.Locale & { getTimeZones?: () => string[] | undefined; timeZones?: string[] };

const zonesCache = new Map<string, readonly string[]>();

/** IANA zones of a country (empty for a code that isn't a country). */
export function countryTimeZones(code: string): readonly string[] {
    if (!/^[A-Z]{2}$/.test(code)) return [];
    let zones = zonesCache.get(code);
    if (!zones) {
        const locale = new Intl.Locale(`und-${code}`) as LocaleWithTimeZones;
        zones = locale.getTimeZones?.() ?? locale.timeZones ?? [];
        zonesCache.set(code, zones);
    }
    return zones;
}

/** Whether the value is an ISO 3166-1 alpha-2 code of a country (one the runtime knows time zones for). */
export function isCountry(value: unknown): value is string {
    return typeof value === "string" && countryTimeZones(value).length > 0;
}

let countries: string[] | undefined;

/** Every country code, sorted. */
export function listCountries(): string[] {
    if (!countries) {
        const letters = Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index));
        countries = letters.flatMap((first) => letters.map((second) => first + second)).filter(isCountry);
    }
    return countries;
}

/**
 * Time zone to preselect for a country with these `zones`: the browser's when it is one of them, else the only one;
 * none for a country with several (the person picks).
 */
export function suggestTimeZone(zones: readonly string[], browserTimeZone?: string | null): string | undefined {
    if (browserTimeZone && zones.includes(browserTimeZone)) return browserTimeZone;
    return zones.length === 1 ? zones[0] : undefined;
}

/** A country as the Church forms offer it: its name in the reader's language and its time zones. */
export type CountryOption = { code: string; name: string; timeZones: string[] };

/** A country's name in `locale`. */
export function countryName(code: string, locale: string): string {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
}

/** Every country, sorted by name in `locale`, with its time zones. */
export function countryOptions(locale: string): CountryOption[] {
    const regionNames = new Intl.DisplayNames([locale], { type: "region" });
    const collator = new Intl.Collator(locale);
    return listCountries()
        .map((code) => ({ code, name: regionNames.of(code) ?? code, timeZones: [...countryTimeZones(code)] }))
        .sort((a, b) => collator.compare(a.name, b.name));
}
