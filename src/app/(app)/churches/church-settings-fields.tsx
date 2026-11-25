"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, type FieldValues, type Path, type PathValue, type UseFormReturn, useWatch } from "react-hook-form";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ChurchSettingsInput } from "@/features/churches/schemas";
import { localeNames, locales } from "@/i18n/config";
import { type CountryOption, suggestTimeZone } from "@/i18n/countries";

const formatZone = (zone: string) => zone.replaceAll("_", " ");

type ChurchSettingsFieldsProps<T extends FieldValues & Omit<ChurchSettingsInput, "name">> = {
    form: UseFormReturn<T>;
    /** Every country, sorted by name in the reader's language, with its time zones */
    countries: CountryOption[];
    /** The browser's time zone (preselected when it belongs to the chosen country) */
    detectedTimeZone: string | null;
    /** Prefix of the inputs' ids (unique on the page) */
    idPrefix: string;
    disabled?: boolean;
};

/**
 * Country, time zone and default language of a Church — the same fields when the Instance administrator creates it and
 * when its Church administrators keep it. Picking a country suggests its time zone.
 */
export function ChurchSettingsFields<T extends FieldValues & Omit<ChurchSettingsInput, "name">>({
    form,
    countries,
    detectedTimeZone,
    idPrefix,
    disabled = false,
}: ChurchSettingsFieldsProps<T>) {
    const t = useTranslations("Churches");
    // The form's own type is wider than these three fields: their paths are fixed by the constraint on T
    const countryPath = "country" as Path<T>;
    const timeZonePath = "timeZone" as Path<T>;
    const languagePath = "defaultLanguage" as Path<T>;

    const countryByCode = useMemo(() => new Map(countries.map((country) => [country.code, country])), [countries]);
    const country = useWatch({ control: form.control, name: countryPath }) as string;
    const timeZones = countryByCode.get(country)?.timeZones ?? [];

    function chooseCountry(code: string | null) {
        const shouldValidate = form.formState.isSubmitted;
        form.setValue(countryPath, (code ?? "") as PathValue<T, Path<T>>, { shouldValidate, shouldDirty: true });
        const suggested = code ? suggestTimeZone(code, detectedTimeZone) : undefined;
        form.setValue(timeZonePath, (suggested ?? "") as PathValue<T, Path<T>>, { shouldValidate, shouldDirty: true });
    }

    return (
        <>
            <Controller
                name={countryPath}
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid} data-disabled={disabled}>
                        <FieldLabel htmlFor={`${idPrefix}-country`}>{t("country")}</FieldLabel>
                        <Combobox
                            items={countries.map(({ code }) => code)}
                            value={(field.value as string) || null}
                            onValueChange={(value) => chooseCountry(value ?? null)}
                            itemToStringLabel={(code: string) => countryByCode.get(code)?.name ?? code}
                            disabled={disabled}>
                            <ComboboxInput
                                id={`${idPrefix}-country`}
                                placeholder={t("countryPlaceholder")}
                                aria-invalid={fieldState.invalid}
                                className="w-full"
                            />
                            <ComboboxContent>
                                <ComboboxEmpty>{t("noCountry")}</ComboboxEmpty>
                                <ComboboxList>
                                    {(code: string) => (
                                        <ComboboxItem key={code} value={code}>
                                            {countryByCode.get(code)?.name ?? code}
                                        </ComboboxItem>
                                    )}
                                </ComboboxList>
                            </ComboboxContent>
                        </Combobox>
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                )}
            />
            <Controller
                name={timeZonePath}
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid} data-disabled={disabled}>
                        <FieldLabel htmlFor={`${idPrefix}-time-zone`}>{t("timeZone")}</FieldLabel>
                        <Combobox
                            items={timeZones}
                            value={(field.value as string) || null}
                            onValueChange={(value) => field.onChange(value ?? "")}
                            itemToStringLabel={formatZone}
                            disabled={disabled || timeZones.length === 0}>
                            <ComboboxInput
                                id={`${idPrefix}-time-zone`}
                                placeholder={t("timeZonePlaceholder")}
                                aria-invalid={fieldState.invalid}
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
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                )}
            />
            <Controller
                name={languagePath}
                control={form.control}
                render={({ field }) => (
                    <Field data-disabled={disabled}>
                        <FieldLabel htmlFor={`${idPrefix}-language`}>{t("defaultLanguage")}</FieldLabel>
                        <Select items={localeNames} value={field.value} onValueChange={field.onChange} disabled={disabled}>
                            <SelectTrigger id={`${idPrefix}-language`} className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {locales.map((option) => (
                                    <SelectItem key={option} value={option} lang={option}>
                                        {localeNames[option]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <FieldDescription>{t("defaultLanguageHint")}</FieldDescription>
                    </Field>
                )}
            />
        </>
    );
}
