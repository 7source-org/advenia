import type { useFormatter } from "next-intl";

/** A Service's date or a deadline ("YYYY-MM-DD") in one of the named formats, whatever zone the reader is in: it is not an instant. */
export const formatLocalDate = (
    format: ReturnType<typeof useFormatter>,
    localDate: string,
    as: "table" | "text",
    options?: { weekday?: "long"; year?: undefined },
) => format.dateTime(new Date(`${localDate}T00:00:00Z`), as, { ...options, timeZone: "UTC" });
