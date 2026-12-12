import { createFormatter, createTranslator } from "next-intl";
import type { Locale } from "@/i18n/config";
import { messagesFor } from "@/i18n/messages";
import type { AssignmentHistoryStatus, ReportKind, ScheduledAssignment, ScheduledPosition, SwapHistoryRow } from "./schemas";

/**
 * The words a Report file is written in, in the viewer's language: the `Reports` namespace, with the marks every
 * screen already uses (Guest, Inactive, Removed person, Awaiting consent, General).
 */
export async function reportLabels(locale: Locale) {
    const t = createTranslator({ locale, messages: await messagesFor(locale) });
    // Local dates and times carry no zone: written at their wall time. The full year, since a printed or forwarded file
    // may be read years later.
    const format = createFormatter({ locale, timeZone: "UTC" });
    const dayMonthYear = { day: "2-digit", month: "2-digit", year: "numeric" } as const;
    return {
        locale,
        /** A local date (`YYYY-MM-DD`) written out, as a file's heading states its period */
        longDate: (date: string) => format.dateTime(new Date(`${date}T00:00:00Z`), { day: "numeric", month: "long", year: "numeric" }),
        /** A local date (`YYYY-MM-DD`) with its weekday, opening a line: "Saturday, June 10, 2028" */
        weekdayDate: (date: string) => {
            const text = format.dateTime(new Date(`${date}T00:00:00Z`), {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
            });
            return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
        },
        /** A local date (`YYYY-MM-DD`) in a table cell, in the viewer's order */
        date: (date: string) => format.dateTime(new Date(`${date}T00:00:00Z`), dayMonthYear),
        /** A local date and time (`YYYY-MM-DDTHH:mm`) in a table cell, in the viewer's order */
        dateTime: (local: string) => format.dateTime(new Date(`${local}:00Z`), { ...dayMonthYear, hour: "2-digit", minute: "2-digit" }),
        number: (value: number) => format.number(value, { maximumFractionDigits: 1 }),
        page: (page: number, pages: number) => t("Reports.file.page", { page, pages }),
        noRate: t("Reports.frequency.noRateMark"),
        reportTitle: (kind: ReportKind) => t(`Reports.kinds.${kind}.title`),
        /** A filter as a file states it: "Period: June 1, 2028 to June 30, 2028" */
        filter: (name: "period" | "ministries" | "outcomes" | "kinds", value: string) =>
            t("Reports.file.filter", { name: t(`Reports.filters.${name}`), value }),
        range: (from: string, to: string) => t("Reports.filters.range", { from, to }),
        guests: (included: boolean) => t("Reports.file.guests", { included: String(included) }),
        noMinistries: t("Reports.file.noMinistries"),
        allOutcomes: t("Reports.filters.allOutcomes"),
        allKinds: t("Reports.filters.allKinds"),
        guest: t("People.badgeGuest"),
        inactive: t("People.badgeInactive"),
        removedPerson: t("Schedules.removedPerson"),
        awaitingConsent: t("Schedules.awaitingConsent"),
        deletedMinistry: (name: string) => t("Reports.deletedMinistry", { name }),
        general: t("Positions.implicit"),
        participation: {
            person: t("Reports.participation.columns.person"),
            marks: t("Reports.participation.columns.marks"),
            served: t("Reports.participation.columns.served"),
            confirmedUpcoming: t("Reports.participation.columns.confirmedUpcoming"),
            pendingOrNoResponse: t("Reports.participation.columns.pendingOrNoResponse"),
            declined: t("Reports.participation.columns.declined"),
        },
        withMarks: (name: string, marks: string) => t("Reports.withMarks", { name, marks }),
        swapKind: (kind: SwapHistoryRow["kind"]) => t(`Swaps.kind.${kind}`),
        swapOutcome: (outcome: SwapHistoryRow["outcome"]) => t(`Swaps.status.${outcome}`),
        voidReason: (reason: NonNullable<SwapHistoryRow["voidReason"]>) => t(`Swaps.voidReason.${reason}`),
        deactivatedChurch: (name: string) => t("History.deactivatedChurch", { name }),
        hours: (start: string, end: string, nextDay: boolean) =>
            nextDay ? t("History.overnightHours", { start, end }) : t("History.hours", { start, end }),
        serviceWhen: (date: string, hours: string) => t("Reports.serviceWhen", { date, hours }),
        historyStatus: (status: AssignmentHistoryStatus) => t(`History.status.${status}`),
        when: (date: string, hours: string) => t("History.when", { date, hours }),
        cancelledService: t("Services.cancelled"),
        /** Where an Assignment of Schedules per period stands */
        scheduledStatus: (status: ScheduledAssignment["status"]) =>
            status === "confirmed" ? t("Schedules.assignmentConfirmed") : t(`History.status.${status}`),
        /** A Position's places: "1 of 3 filled · 2 vacant" */
        coverage: ({ filled, target, vacant, overTarget }: ScheduledPosition) =>
            t("Reports.schedules.coverage", { filled, target, vacant, overTarget }),
        noSchedules: t("Reports.schedules.empty"),
        schedules: {
            date: t("Reports.schedules.columns.date"),
            hours: t("Reports.schedules.columns.hours"),
            service: t("Reports.schedules.columns.service"),
            ministry: t("Reports.schedules.columns.ministry"),
            position: t("Reports.schedules.columns.position"),
            target: t("Reports.schedules.columns.target"),
            filled: t("Reports.schedules.columns.filled"),
            vacant: t("Reports.schedules.columns.vacant"),
            overTarget: t("Reports.schedules.columns.overTarget"),
            person: t("Reports.schedules.columns.person"),
            marks: t("Reports.schedules.columns.marks"),
            status: t("Reports.schedules.columns.status"),
        },
        history: {
            church: t("History.columns.church"),
            ministry: t("History.columns.ministry"),
            service: t("History.columns.service"),
            date: t("History.columns.date"),
            hours: t("History.columns.hours"),
            timeZone: t("History.columns.timeZone"),
            position: t("History.columns.position"),
            status: t("History.columns.status"),
        },
        swaps: {
            requestedAt: t("Reports.swaps.columns.requestedAt"),
            kind: t("Reports.swaps.columns.kind"),
            outcome: t("Reports.swaps.columns.outcome"),
            voidReason: t("Reports.swaps.columns.voidReason"),
            ministry: t("Reports.swaps.columns.ministry"),
            requester: t("Reports.swaps.columns.requester"),
            requesterService: t("Reports.swaps.columns.requesterService"),
            requesterServiceDate: t("Reports.swaps.columns.requesterServiceDate"),
            requesterPosition: t("Reports.swaps.columns.requesterPosition"),
            recipient: t("Reports.swaps.columns.recipient"),
            targetService: t("Reports.swaps.columns.targetService"),
            targetServiceDate: t("Reports.swaps.columns.targetServiceDate"),
            targetPosition: t("Reports.swaps.columns.targetPosition"),
            resolvedAt: t("Reports.swaps.columns.resolvedAt"),
            reason: t("Reports.swaps.columns.reason"),
        },
        frequency: {
            ministry: t("Reports.frequency.columns.ministry"),
            position: t("Reports.frequency.columns.position"),
            services: t("Reports.frequency.columns.services"),
            target: t("Reports.frequency.columns.target"),
            filled: t("Reports.frequency.columns.filled"),
            vacant: t("Reports.frequency.columns.vacant"),
            overTarget: t("Reports.frequency.columns.overTarget"),
            confirmed: t("Reports.frequency.columns.confirmed"),
            pending: t("Reports.frequency.columns.pending"),
            declined: t("Reports.frequency.columns.declined"),
            confirmationRate: t("Reports.frequency.columns.confirmationRatePercent"),
            declineRate: t("Reports.frequency.columns.declineRatePercent"),
        },
    };
}

export type ReportLabels = Awaited<ReturnType<typeof reportLabels>>;
