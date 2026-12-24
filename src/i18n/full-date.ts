import type { createFormatter } from "next-intl";
import type { Locale } from "./config";

const opening = (text: string, locale: Locale) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);

/** A local date (`YYYY-MM-DD`) with its weekday, opening a line: "Saturday, June 10, 2028", "Sábado, 10 de junho de 2028". */
export function fullDate(format: ReturnType<typeof createFormatter>, locale: Locale, date: string) {
    return opening(format.dateTime(new Date(`${date}T00:00:00Z`), "text", { weekday: "long", timeZone: "UTC" }), locale);
}

/** A month (`YYYY-MM`) opening a line: "June 2028", "Junho de 2028". */
export function fullMonth(format: ReturnType<typeof createFormatter>, locale: Locale, month: string) {
    return opening(format.dateTime(new Date(`${month}-01T00:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" }), locale);
}
