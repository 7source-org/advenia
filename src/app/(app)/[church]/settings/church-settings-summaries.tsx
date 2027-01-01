import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Church } from "@/features/churches/schemas";
import type { DataProtectionContact } from "@/features/privacy/schemas";
import { localeNames } from "@/i18n/config";
import { formatPhone } from "@/lib/phone";
import type { ChurchSettingsData } from "./church-settings-form";

/** Read-only cards for someone who may view Church settings without editing them (neither forms nor lists are sent). */
export async function ChurchSettingsSummaries({
    church,
    confirmationDeadlineDays,
    reminderDays,
    contact,
    requireConsent,
    retentionMonths,
}: {
    church: ChurchSettingsData;
    confirmationDeadlineDays: number | null;
    reminderDays: number[];
    contact: DataProtectionContact | null;
    requireConsent: boolean;
    retentionMonths: Church["retentionMonths"];
}) {
    const [t, tChurches, tPrivacy, tConsent] = await Promise.all([
        getTranslations("ChurchSettings"),
        getTranslations("Churches"),
        getTranslations("Privacy"),
        getTranslations("Consent"),
    ]);

    const generalRows = [
        [tChurches("name"), church.name],
        [tChurches("country"), church.countryName],
        [tChurches("timeZone"), church.timeZone.replaceAll("_", " ")],
        [tChurches("defaultLanguage"), localeNames[church.defaultLanguage]],
    ];

    const contactRows = contact
        ? [
              [tPrivacy("contactName"), contact.name],
              [tPrivacy("contactEmail"), contact.email],
              ...(contact.phone ? [[tPrivacy("contactPhone"), formatPhone(contact.phone, church.country)]] : []),
          ]
        : null;

    return (
        <>
            <Card className="max-w-xl">
                <CardHeader>
                    <CardTitle>{t("settingsTitle")}</CardTitle>
                    <CardDescription>{t("readOnly")}</CardDescription>
                </CardHeader>
                <CardContent>
                    <dl className="grid gap-4 sm:grid-cols-[auto_1fr] sm:gap-x-6">
                        {generalRows.map(([term, value]) => (
                            <div key={term} className="contents">
                                <dt className="text-muted-foreground text-sm">{term}</dt>
                                <dd className="text-base font-medium">{value}</dd>
                            </div>
                        ))}
                    </dl>
                </CardContent>
            </Card>

            <Card className="max-w-xl">
                <CardHeader>
                    <CardTitle>{t("confirmationDeadlineTitle")}</CardTitle>
                    <CardDescription>{t("confirmationDeadlineDescription")}</CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="space-y-2 text-base">
                        <p className="font-medium">
                            {confirmationDeadlineDays === null
                                ? t("confirmationDeadlineDisabled")
                                : t("confirmationDeadlineReadOnlyValue", { count: confirmationDeadlineDays })}
                        </p>
                        <p className="text-muted-foreground">{t("confirmationDeadlineHint")}</p>
                    </div>
                </CardContent>
            </Card>

            <Card className="max-w-xl">
                <CardHeader>
                    <CardTitle>{t("reminderDaysTitle")}</CardTitle>
                    <CardDescription>{t("reminderDaysDescription")}</CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="space-y-2 text-base">
                        <p className="font-medium">
                            {reminderDays.length === 0
                                ? t("reminderDaysOff")
                                : t("reminderDaysReadOnlyValue", { days: reminderDays.join(", ") })}
                        </p>
                        <p className="text-muted-foreground">{t("reminderDaysHint")}</p>
                    </div>
                </CardContent>
            </Card>

            <Card className="max-w-xl">
                <CardHeader>
                    <CardTitle>{tPrivacy("settingsTitle")}</CardTitle>
                    <CardDescription>{tPrivacy("settingsDescription")}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                    <div className="space-y-1 border-b pb-4 text-base">
                        <p className="text-muted-foreground">{tPrivacy("retentionTitle")}</p>
                        <p className="font-medium">
                            {retentionMonths === null
                                ? tPrivacy("retentionNever")
                                : tPrivacy("retentionMonths", { months: retentionMonths })}
                        </p>
                        {retentionMonths === null && <p className="text-muted-foreground">{tPrivacy("retentionNeverReminder")}</p>}
                    </div>
                    <div className="space-y-1 border-b pb-4 text-base">
                        <p className="text-muted-foreground">{tConsent("require")}</p>
                        <p className="font-medium">{tConsent(requireConsent ? "requireEnabled" : "requireDisabled")}</p>
                        <p className="text-muted-foreground">{tConsent("requireDescription")}</p>
                    </div>
                    <div className="flex flex-col gap-1">
                        <p className="font-medium">{tPrivacy("contactTitle")}</p>
                        <p className="text-muted-foreground text-sm">{tPrivacy("contactDescription")}</p>
                    </div>
                    {contactRows ? (
                        <dl className="grid gap-4 sm:grid-cols-[auto_1fr] sm:gap-x-6">
                            {contactRows.map(([term, value]) => (
                                <div key={term} className="contents">
                                    <dt className="text-muted-foreground text-sm">{term}</dt>
                                    <dd className="text-base font-medium break-all">{value}</dd>
                                </div>
                            ))}
                        </dl>
                    ) : (
                        <p className="text-muted-foreground text-sm">{tPrivacy("contactNotSet")}</p>
                    )}
                </CardContent>
            </Card>
        </>
    );
}
