import { createTranslator } from "next-intl";
import { formatServiceHours } from "@/components/format-service-hours";
import type { ServiceSummary } from "@/features/services/schemas";
import type { WelcomeSubject } from "@/features/welcome-phrases/schemas";
import { standaloneVerse } from "@/features/welcome-phrases/service";
import type { Locale } from "@/i18n/config";
import { fullDate, fullMonth } from "@/i18n/full-date";
import { formatterFor } from "@/i18n/formats";
import { messagesFor } from "@/i18n/messages";

/** The words a notice-board sheet is written in, in the Church's language, whoever generates it. */
export async function sheetLabels(locale: Locale) {
    const messages = await messagesFor(locale);
    const t = createTranslator({ locale, messages, namespace: "NoticeBoard" });
    const services = createTranslator({ locale, messages, namespace: "Services" });
    const schedules = createTranslator({ locale, messages, namespace: "Schedules" });
    // Local dates and hours carry no zone: written at their wall time
    const format = formatterFor(locale, "UTC");
    return {
        unifiedSchedule: t("unifiedSchedule"),
        monthlySchedule: t("monthlySchedule"),
        everyMinistry: t("month.everyMinistry"),
        everyService: t("month.everyService"),
        implicitPosition: schedules("implicitPosition"),
        /** A Service's full date and hours, opening a line: "Saturday, June 10, 2028 · 9:00 AM – 11:00 AM" */
        serviceWhen: (service: ServiceSummary) =>
            `${fullDate(format, locale, service.localDate)} · ${formatServiceHours(format, services, service)}`,
        /** "June 2028" */
        month: (month: string) => fullMonth(format, locale, month),
        /** A local date's short weekday, as a mark under its day: "SAT", "SÁB" */
        weekday: (localDate: string) =>
            format
                .dateTime(new Date(`${localDate}T00:00:00Z`), { weekday: "short", timeZone: "UTC" })
                .replace(".", "")
                .toLocaleUpperCase(locale),
        serviceHours: (service: ServiceSummary) => formatServiceHours(format, services, service),
        /** The Bible verse a sheet ends with, always the same for the same `key` */
        verse: (subject: WelcomeSubject, key: string) => standaloneVerse(subject, key, locale),
        /** When the sheet was generated, in the Church's time zone */
        generated: (at: Date, timeZone: string) =>
            t("sheet.generated", {
                date: format.dateTime(at, "text", { timeZone }),
                time: format.dateTime(at, { timeStyle: "short", timeZone }),
            }),
    };
}

export type SheetLabels = Awaited<ReturnType<typeof sheetLabels>>;
