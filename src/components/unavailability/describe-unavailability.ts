import type { useFormatter, useTranslations } from "next-intl";
import { formatLocalDate } from "@/components/format-local-date";
import type { Unavailability } from "@/features/unavailability/schemas";

type Format = ReturnType<typeof useFormatter>;
type T = ReturnType<typeof useTranslations<"Unavailability">>;

// Plain dates and wall-clock hours: formatted as written, never shifted by a time zone
const plainDate = (format: Format, date: string, { weekday = false, year }: { weekday?: boolean; year: boolean }) =>
    formatLocalDate(format, date, "text", { ...(weekday && { weekday: "long" }), ...(!year && { year: undefined }) });

/**
 * Whether these dates say their year: all of them, when one is not in the reader's current year (`now`, from `useNow`: the
 * server's, so that both renders agree on New Year's Eve). Without `now` they always do.
 */
const needsYear = (format: Format, dates: (string | null)[], now?: Date) => {
    if (!now) return true;
    const thisYear = format.dateTime(now, { year: "numeric" });
    return dates.some((date) => date && !date.startsWith(`${thisYear}-`));
};

const plainTime = (format: Format, time: string) =>
    format.dateTime(new Date(`2000-01-01T${time}:00Z`), { timeStyle: "short", timeZone: "UTC" });

/** A weekday's name (0 = Sunday) in the reader's language: 2023-01-01 was a Sunday. */
export const weekdayName = (format: Format, weekday: number) =>
    format.dateTime(new Date(Date.UTC(2023, 0, 1 + weekday, 12)), { weekday: "long", timeZone: "UTC" });

/**
 * "Sunday, November 12 · All day", "From December 28, 2028 to January 3, 2029 · 19:00–21:00", "Every Wednesday until December 31 ·
 * …". The year shows unless every date is in the current one, `now`'s; leave `now` out of what is read later, such as an export.
 */
export function describeUnavailability(
    format: Format,
    t: T,
    {
        kind,
        startDate,
        endDate,
        weekday,
        startTime,
        endTime,
    }: Pick<Unavailability, "kind" | "startDate" | "endDate" | "weekday" | "startTime" | "endTime">,
    now?: Date,
) {
    // The start of a weekly one is the day it was recorded, which is not told
    const year = needsYear(format, [kind === "weekly" ? null : startDate, endDate], now);
    const period =
        kind === "weekly"
            ? endDate
                ? t("weeklyUntil", { weekday: weekdayName(format, weekday ?? 0), end: plainDate(format, endDate, { year }) })
                : t("weekly", { weekday: weekdayName(format, weekday ?? 0) })
            : endDate && endDate !== startDate
              ? t("range", { start: plainDate(format, startDate, { year }), end: plainDate(format, endDate, { year }) })
              : plainDate(format, startDate, { weekday: true, year });
    const hours = startTime && endTime ? t("hours", { start: plainTime(format, startTime), end: plainTime(format, endTime) }) : t("allDay");
    return t("period", { period, hours });
}

/** "Saturday, November 4 · 09:00–10:30": a Service's local date and hours in its Church, as written; the year as above. */
export const describeServiceTime = (
    format: Format,
    t: T,
    { localDate, startTime, endTime }: { localDate: string; startTime: string; endTime: string },
    now?: Date,
) =>
    t("period", {
        period: plainDate(format, localDate, { weekday: true, year: needsYear(format, [localDate], now) }),
        hours: t("hours", { start: plainTime(format, startTime), end: plainTime(format, endTime) }),
    });
