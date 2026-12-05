import type { useFormatter, useTranslations } from "next-intl";
import type { Unavailability } from "@/features/unavailability/schemas";

type Format = ReturnType<typeof useFormatter>;
type T = ReturnType<typeof useTranslations<"Unavailability">>;

// Plain dates and wall-clock hours: formatted as written, never shifted by a time zone
const plainDate = (format: Format, date: string, weekday: boolean) =>
    format.dateTime(new Date(`${date}T12:00:00Z`), {
        day: "numeric",
        month: "long",
        ...(weekday && { weekday: "long" }),
        timeZone: "UTC",
    });
const plainTime = (format: Format, time: string) =>
    format.dateTime(new Date(`2000-01-01T${time}:00Z`), { timeStyle: "short", timeZone: "UTC" });

/** A weekday's name (0 = Sunday) in the reader's language: 2023-01-01 was a Sunday. */
export const weekdayName = (format: Format, weekday: number) =>
    format.dateTime(new Date(Date.UTC(2023, 0, 1 + weekday, 12)), { weekday: "long", timeZone: "UTC" });

/** "Sunday, November 12 · All day", "From November 10 to November 14 · 19:00–21:00", "Every Wednesday until December 31 · …". */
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
) {
    const period =
        kind === "weekly"
            ? endDate
                ? t("weeklyUntil", { weekday: weekdayName(format, weekday ?? 0), end: plainDate(format, endDate, false) })
                : t("weekly", { weekday: weekdayName(format, weekday ?? 0) })
            : endDate && endDate !== startDate
              ? t("range", { start: plainDate(format, startDate, false), end: plainDate(format, endDate, false) })
              : plainDate(format, startDate, true);
    const hours = startTime && endTime ? t("hours", { start: plainTime(format, startTime), end: plainTime(format, endTime) }) : t("allDay");
    return t("period", { period, hours });
}

/** "Saturday, November 4 · 09:00–10:30": a Service's local date and hours in its Church, as written. */
export const describeServiceTime = (
    format: Format,
    t: T,
    { localDate, startTime, endTime }: { localDate: string; startTime: string; endTime: string },
) =>
    t("period", {
        period: plainDate(format, localDate, true),
        hours: t("hours", { start: plainTime(format, startTime), end: plainTime(format, endTime) }),
    });
