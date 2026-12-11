import { createTranslator } from "next-intl";
import type { Locale } from "@/i18n/config";
import { messagesFor } from "@/i18n/messages";

/**
 * The words a Report file is written in, in the viewer's language: the `Reports` namespace, with the marks every
 * screen already uses (Guest, Inactive, Removed person, Awaiting consent, General).
 */
export async function reportLabels(locale: Locale) {
    const t = createTranslator({ locale, messages: await messagesFor(locale) });
    return {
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
