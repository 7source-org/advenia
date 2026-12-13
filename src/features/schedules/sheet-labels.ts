import { createFormatter, createTranslator } from "next-intl";
import { formatServiceHours } from "@/components/format-service-hours";
import type { ServiceSummary } from "@/features/services/schemas";
import type { Locale } from "@/i18n/config";
import { messagesFor } from "@/i18n/messages";

/** The words a notice-board sheet is written in, in the Church's language, whoever generates it. */
export async function sheetLabels(locale: Locale) {
    const messages = await messagesFor(locale);
    const t = createTranslator({ locale, messages, namespace: "NoticeBoard" });
    const services = createTranslator({ locale, messages, namespace: "Services" });
    const schedules = createTranslator({ locale, messages, namespace: "Schedules" });
    // Local dates and hours carry no zone: written at their wall time
    const format = createFormatter({ locale, timeZone: "UTC" });
    return {
        unifiedSchedule: t("unifiedSchedule"),
        implicitPosition: schedules("implicitPosition"),
        /** A Service's full date and hours, opening a line: "Saturday, June 10, 2028 · 9:00 AM – 11:00 AM" */
        serviceWhen: (service: ServiceSummary) => {
            const date = format.dateTime(new Date(`${service.localDate}T00:00:00Z`), { dateStyle: "full" });
            return `${date.charAt(0).toLocaleUpperCase(locale)}${date.slice(1)} · ${formatServiceHours(format, services, service)}`;
        },
        /** When the sheet was generated, in the Church's time zone */
        generated: (at: Date, timeZone: string) =>
            t("sheet.generated", {
                date: format.dateTime(at, { dateStyle: "long", timeZone }),
                time: format.dateTime(at, { timeStyle: "short", timeZone }),
            }),
    };
}

export type SheetLabels = Awaited<ReturnType<typeof sheetLabels>>;
