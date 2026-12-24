import type { useFormatter, useTranslations } from "next-intl";

/** An announced hour ("HH:MM") as the reader's language writes it, whatever zone they are in: it is not an instant. */
export const announcedHour = (format: ReturnType<typeof useFormatter>, time: string) =>
    format.dateTime(new Date(`2000-01-01T${time}:00Z`), { timeStyle: "short", timeZone: "UTC" });

export function formatServiceHours(
    format: ReturnType<typeof useFormatter>,
    t: ReturnType<typeof useTranslations<"Services">>,
    { startTime, endTime, endsNextDay }: { startTime: string; endTime: string; endsNextDay: boolean },
) {
    // Format civil hours directly, including a pending hour that has no instant yet.
    return t(endsNextDay ? "overnightHours" : "hours", { start: announcedHour(format, startTime), end: announcedHour(format, endTime) });
}
