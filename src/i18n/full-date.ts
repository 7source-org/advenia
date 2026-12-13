import type { createFormatter } from "next-intl";
import type { Locale } from "./config";

/** A local date (`YYYY-MM-DD`) with its weekday, opening a line: "Saturday, June 10, 2028", "Sábado, 10 de junho de 2028". */
export function fullDate(format: ReturnType<typeof createFormatter>, locale: Locale, date: string) {
    const text = format.dateTime(new Date(`${date}T00:00:00Z`), { dateStyle: "full", timeZone: "UTC" });
    return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}
