"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Preferences } from "@/features/preferences/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { type Locale, localeNames, locales } from "@/i18n/config";
import { listTimeZones } from "@/i18n/time-zone";
import { failureOf } from "@/lib/form-refusal";
import { savePreferencesAction } from "./actions";

/** Select value of "follow the system default" (the preference is stored as null) */
const DEFAULT = "default";

const formatZone = (zone: string) => zone.replaceAll("_", " ");

type PreferencesFormProps = {
    preferences: Preferences;
    detectedTimeZone: string | null;
};

type FormValues = Pick<Preferences, "locale" | "timeZone" | "receiveReminders">;

const valuesOf = ({ locale, timeZone, receiveReminders }: Preferences): FormValues => ({ locale, timeZone, receiveReminders });

export function PreferencesForm({ preferences, detectedTimeZone }: PreferencesFormProps) {
    const t = useTranslations("Settings");
    const common = useTranslations("Common");
    const call = useServerAction();
    const format = useFormatter();
    const form = useForm<FormValues>({ defaultValues: valuesOf(preferences) });
    const page = usePageForm(form, { values: valuesOf(preferences), version: undefined }, { focus: "locale" });
    const timeZone = useWatch({ control: form.control, name: "timeZone" });
    // Request time shared by server and client render (set in src/i18n/request.ts), refreshed every minute
    const now = useNow({ updateInterval: 60_000 });

    // The browser's own list, made when the field is reached
    const [timeZones, setTimeZones] = useState<string[]>([]);
    const offerTimeZones = () => setTimeZones((offered) => (offered.length > 0 ? offered : listTimeZones(preferences.timeZone)));

    const defaultTimeZone = detectedTimeZone ?? preferences.defaults.timeZone;
    const effectiveTimeZone = timeZone ?? defaultTimeZone;
    const localeItems = {
        [DEFAULT]: `${t("systemDefault")} (${localeNames[preferences.defaults.locale]})`,
        ...localeNames,
    };

    async function save(values: FormValues) {
        if (!form.formState.isDirty) {
            toast.success(common("unchanged"));
            return;
        }
        const result = await page.save(
            () => call(savePreferencesAction, values),
            (saved) => ({ values: valuesOf(saved), version: undefined }),
        );
        if (!result.ok) return;
        toast.success(t("saved"));
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("preferencesTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={form.handleSubmit(save)} noValidate>
                    <FieldGroup>
                        <Controller
                            name="locale"
                            control={form.control}
                            render={({ field }) => (
                                <Field>
                                    <FieldLabel htmlFor="settings-language">{t("language")}</FieldLabel>
                                    <Select
                                        items={localeItems}
                                        value={field.value ?? DEFAULT}
                                        onValueChange={(value) => field.onChange(value === DEFAULT ? null : (value as Locale))}>
                                        <SelectTrigger ref={field.ref} id="settings-language" className="w-full">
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
                                    <FieldDescription>
                                        {t("languageHint", { language: localeNames[preferences.defaults.locale] })}
                                    </FieldDescription>
                                </Field>
                            )}
                        />
                        <Controller
                            name="timeZone"
                            control={form.control}
                            render={({ field }) => (
                                <Field>
                                    <FieldLabel htmlFor="settings-time-zone">{t("timeZone")}</FieldLabel>
                                    <Combobox
                                        items={timeZones}
                                        value={field.value}
                                        onValueChange={(value) => field.onChange(value ?? null)}
                                        onOpenChange={(open) => open && offerTimeZones()}
                                        itemToStringLabel={formatZone}>
                                        <ComboboxInput
                                            ref={field.ref}
                                            id="settings-time-zone"
                                            onFocus={offerTimeZones}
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
                            )}
                        />
                        <Controller
                            name="receiveReminders"
                            control={form.control}
                            render={({ field }) => (
                                <Field orientation="horizontal">
                                    <Checkbox
                                        ref={field.ref}
                                        id="settings-reminders"
                                        aria-labelledby="settings-reminders-label"
                                        aria-describedby="settings-reminders-hint"
                                        checked={field.value}
                                        onCheckedChange={(checked) => field.onChange(checked === true)}
                                    />
                                    <FieldContent>
                                        <FieldLabel id="settings-reminders-label" htmlFor="settings-reminders">
                                            {t("receiveReminders")}
                                        </FieldLabel>
                                        <FieldDescription id="settings-reminders-hint">{t("receiveRemindersHint")}</FieldDescription>
                                    </FieldContent>
                                </Field>
                            )}
                        />
                        <ActionFailure failure={failureOf(form)} />
                        <Field orientation="horizontal">
                            <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("saving")}>
                                {t("save")}
                            </PendingButton>
                        </Field>
                    </FieldGroup>
                </form>
                {page.question}
            </CardContent>
        </Card>
    );
}
