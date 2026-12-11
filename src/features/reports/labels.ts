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
        deleted: t("Reports.deleted"),
        participation: {
            person: t("Reports.participation.columns.person"),
            marks: t("Reports.participation.columns.marks"),
            served: t("Reports.participation.columns.served"),
            confirmedUpcoming: t("Reports.participation.columns.confirmedUpcoming"),
            pendingOrNoResponse: t("Reports.participation.columns.pendingOrNoResponse"),
            declined: t("Reports.participation.columns.declined"),
        },
    };
}

export type ReportLabels = Awaited<ReturnType<typeof reportLabels>>;
