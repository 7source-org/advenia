import type { useFormatter, useTranslations } from "next-intl";
import type { CreateServiceInput } from "@/features/services/schemas";

export function formatServiceHours(
    format: ReturnType<typeof useFormatter>,
    t: ReturnType<typeof useTranslations<"Services">>,
    { startTime, endTime, endsNextDay }: Pick<CreateServiceInput, "startTime" | "endTime" | "endsNextDay">,
) {
    // Format civil hours directly, including a pending hour that has no instant yet.
    const hours = (time: string) => format.dateTime(new Date(`2000-01-01T${time}:00Z`), { timeStyle: "short", timeZone: "UTC" });
    return t(endsNextDay ? "overnightHours" : "hours", { start: hours(startTime), end: hours(endTime) });
}
