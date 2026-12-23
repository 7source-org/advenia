"use client";

import { useRouter } from "next/navigation";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Preferences } from "@/features/preferences/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { type Locale, localeNames, locales } from "@/i18n/config";
import { savePreferencesAction } from "./actions";

/** Select value of "follow the system default" (the preference is stored as null) */
const DEFAULT = "default";

const formatZone = (zone: string) => zone.replaceAll("_", " ");

type PreferencesFormProps = {
    preferences: Preferences;
    timeZones: string[];
    detectedTimeZone: string | null;
};

export function PreferencesForm({ preferences, timeZones, detectedTimeZone }: PreferencesFormProps) {
    const t = useTranslations("Settings");
    const call = useServerAction();
    const format = useFormatter();
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const [locale, setLocale] = useState<Locale | null>(preferences.locale);
    const [timeZone, setTimeZone] = useState<string | null>(preferences.timeZone);
    const [receiveReminders, setReceiveReminders] = useState(preferences.receiveReminders);
    // Request time shared by server and client render (set in src/i18n/request.ts), refreshed every minute
    const now = useNow({ updateInterval: 60_000 });

    const defaultTimeZone = detectedTimeZone ?? preferences.defaults.timeZone;
    const effectiveTimeZone = timeZone ?? defaultTimeZone;
    const localeItems = {
        [DEFAULT]: `${t("systemDefault")} (${localeNames[preferences.defaults.locale]})`,
        ...localeNames,
    };

    function save() {
        startTransition(async () => {
            const result = await call(savePreferencesAction, { locale, timeZone, receiveReminders });
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            toast.success(t("saved"));
            router.refresh();
        });
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("preferencesTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
                <FieldGroup>
                    <Field>
                        <FieldLabel htmlFor="settings-language">{t("language")}</FieldLabel>
                        <Select
                            items={localeItems}
                            value={locale ?? DEFAULT}
                            onValueChange={(value) => setLocale(value === DEFAULT ? null : (value as Locale))}>
                            <SelectTrigger id="settings-language" className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={DEFAULT}>{localeItems[DEFAULT]}</SelectItem>
                                {locales.map((option) => (
                                    <SelectItem key={option} value={option} lang={option}>
                                        {localeNames[option]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <FieldDescription>{t("languageHint", { language: localeNames[preferences.defaults.locale] })}</FieldDescription>
                    </Field>

                    <Field>
                        <FieldLabel htmlFor="settings-time-zone">{t("timeZone")}</FieldLabel>
                        <Combobox
                            items={timeZones}
                            value={timeZone}
                            onValueChange={(value) => setTimeZone(value ?? null)}
                            itemToStringLabel={formatZone}>
                            <ComboboxInput
                                id="settings-time-zone"
                                placeholder={`${t("systemDefault")} (${formatZone(defaultTimeZone)})`}
                                showClear
                                className="w-full"
                            />
                            <ComboboxContent>
                                <ComboboxEmpty>{t("noTimeZone")}</ComboboxEmpty>
                                <ComboboxList>
                                    {(zone: string) => (
                                        <ComboboxItem key={zone} value={zone}>
                                            {formatZone(zone)}
                                        </ComboboxItem>
                                    )}
                                </ComboboxList>
                            </ComboboxContent>
                        </Combobox>
                        <FieldDescription>
                            {detectedTimeZone
                                ? t("timeZoneDetected", { timeZone: formatZone(detectedTimeZone) })
                                : t("timeZoneHint", { timeZone: formatZone(preferences.defaults.timeZone) })}
                            {" · "}
                            {t("now", { time: format.dateTime(now, { timeStyle: "short", timeZone: effectiveTimeZone }) })}
                        </FieldDescription>
                    </Field>

                    <Field orientation="horizontal">
                        <Checkbox
                            id="settings-reminders"
                            aria-labelledby="settings-reminders-label"
                            aria-describedby="settings-reminders-hint"
                            checked={receiveReminders}
                            onCheckedChange={(checked) => setReceiveReminders(checked === true)}
                        />
                        <FieldContent>
                            <FieldLabel id="settings-reminders-label" htmlFor="settings-reminders">
                                {t("receiveReminders")}
                            </FieldLabel>
                            <FieldDescription id="settings-reminders-hint">{t("receiveRemindersHint")}</FieldDescription>
                        </FieldContent>
                    </Field>

                    <Field orientation="horizontal">
                        <PendingButton onClick={save} pending={pending} pendingLabel={t("saving")}>
                            {t("save")}
                        </PendingButton>
                    </Field>
                </FieldGroup>
            </CardContent>
        </Card>
    );
}
