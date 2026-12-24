import type { DateTimeFormatOptions, useFormatter } from "next-intl";

type Formatter = ReturnType<typeof useFormatter>;

/**
 * Formats a `NotifiedAssignment`'s date in its Service time zone, falling back to its local calendar date (UTC noon)
 * when the Service's hours were under time zone review (`startsAt === null`).
 */
export function formatNotifiedDate(
    format: Formatter,
    item: { startsAt: string | null; localDate?: string; timeZone: string },
    name: "table" | "text",
    options?: Omit<DateTimeFormatOptions, "timeZone">,
): string | null {
    if (item.startsAt) {
        return format.dateTime(new Date(item.startsAt), name, { ...options, timeZone: item.timeZone });
    }
    if (item.localDate) {
        return format.dateTime(new Date(`${item.localDate}T12:00:00Z`), name, { ...options, timeZone: "UTC" });
    }
    return null;
}
