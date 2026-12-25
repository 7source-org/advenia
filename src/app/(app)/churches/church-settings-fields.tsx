"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, type FieldValues, type Path, type PathValue, type UseFormReturn, useWatch } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ChurchSettingsInput } from "@/features/churches/schemas";
import { localeNames, locales } from "@/i18n/config";
import { suggestTimeZone } from "@/i18n/countries";
import { CountryListCombobox } from "./country-list-combobox";
import { useCountries } from "./use-countries";

const formatZone = (zone: string) => zone.replaceAll("_", " ");

type ChurchSettingsFieldsProps<T extends FieldValues & Omit<ChurchSettingsInput, "name">> = {
    form: UseFormReturn<T>;
    /** The Church's country, named in the reader's language: shown before the list of all of them is read */
    current?: { code: string; name: string };
    /** The browser's time zone (preselected when it belongs to the chosen country) */
    detectedTimeZone: string | null;
    /** Prefix of the inputs' ids (unique on the page) */
    idPrefix: string;
};

/**
 * Country, time zone and default language of a Church — the same fields when the Instance administrator creates it and
 * when its Church administrators keep it. Picking a country suggests its time zone. The countries and their time zones are
 * read when one of the two fields is reached.
 */
export function ChurchSettingsFields<T extends FieldValues & Omit<ChurchSettingsInput, "name">>({
    form,
    current,
    detectedTimeZone,
    idPrefix,
}: ChurchSettingsFieldsProps<T>) {
    const t = useTranslations("Churches");
    // The form's own type is wider than these three fields: their paths are fixed by the constraint on T
    const countryPath = "country" as Path<T>;
    const timeZonePath = "timeZone" as Path<T>;
    const languagePath = "defaultLanguage" as Path<T>;

    const { countries, ...list } = useCountries();
    const countryByCode = useMemo(() => new Map(countries?.map((country) => [country.code, country])), [countries]);
    const country = useWatch({ control: form.control, name: countryPath }) as string;
    const zonesOf = (code: string) => countryByCode.get(code)?.timeZones ?? [];
    const nameOf = (code: string) => countryByCode.get(code)?.name ?? (code === current?.code ? current.name : code);

    function chooseCountry(code: string) {
        const shouldValidate = form.formState.isSubmitted;
        form.setValue(countryPath, code as PathValue<T, Path<T>>, { shouldValidate, shouldDirty: true });
        const suggested = suggestTimeZone(zonesOf(code), detectedTimeZone);
        form.setValue(timeZonePath, (suggested ?? "") as PathValue<T, Path<T>>, { shouldValidate, shouldDirty: true });
    }

    return (
        <>
            <Controller
                name={countryPath}
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={`${idPrefix}-country`}>{t("country")}</FieldLabel>
                        <CountryListCombobox
                            id={`${idPrefix}-country`}
                            ref={field.ref}
                            items={countries?.map(({ code }) => code)}
                            {...list}
                            value={field.value as string}
                            onChoose={chooseCountry}
                            labelOf={nameOf}
                            placeholder={t("countryPlaceholder")}
                            emptyMessage={t("noCountry")}
                            aria-invalid={fieldState.invalid}
                        />
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                )}
            />
            <Controller
                name={timeZonePath}
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={`${idPrefix}-time-zone`}>{t("timeZone")}</FieldLabel>
                        <CountryListCombobox
                            id={`${idPrefix}-time-zone`}
                            ref={field.ref}
                            items={countries && zonesOf(country)}
                            {...list}
                            value={field.value as string}
                            onChoose={field.onChange}
                            labelOf={formatZone}
                            placeholder={t("timeZonePlaceholder")}
                            emptyMessage={t("noTimeZone")}
                            aria-invalid={fieldState.invalid}
                            disabled={countries ? zonesOf(country).length === 0 : !country}
                        />
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                )}
            />
            <Controller
                name={languagePath}
                control={form.control}
                render={({ field }) => (
                    <Field>
                        <FieldLabel htmlFor={`${idPrefix}-language`}>{t("defaultLanguage")}</FieldLabel>
                        <Select items={localeNames} value={field.value} onValueChange={field.onChange}>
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
