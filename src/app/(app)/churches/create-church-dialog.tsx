"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type CreateChurchInput, createChurchSchema } from "@/features/churches/schemas";
import { suggestSlug } from "@/features/churches/slug";
import { isLocale, localeNames, locales } from "@/i18n/config";
import { suggestTimeZone } from "@/i18n/countries";
import { createChurchAction } from "./actions";

export type CountryOption = { code: string; name: string; timeZones: string[] };

type CreateChurchDialogProps = {
    /** Every country, sorted by name in the reader's language, with its time zones */
    countries: CountryOption[];
    /** The browser's time zone (preselected when it belongs to the chosen country) */
    detectedTimeZone: string | null;
    /** Base URL shown in the slug hint */
    appUrl: string;
    label: string;
};

const formatZone = (zone: string) => zone.replaceAll("_", " ");

export function CreateChurchDialog({ countries, detectedTimeZone, appUrl, label }: CreateChurchDialogProps) {
    const t = useTranslations("Churches");
    const tValidation = useTranslations("Validation");
    const locale = useLocale();
    const [open, setOpen] = useState(false);
    // The slug follows the name until the person edits it
    const [slugEdited, setSlugEdited] = useState(false);
    const schema = useMemo(() => createChurchSchema(tValidation), [tValidation]);
    const defaultValues: CreateChurchInput = {
        name: "",
        slug: "",
        country: "",
        timeZone: "",
        defaultLanguage: isLocale(locale) ? locale : "en",
        administratorEmail: "",
        administratorName: "",
    };
    const form = useForm<CreateChurchInput>({ resolver: zodResolver(schema), defaultValues });

    const countryByCode = useMemo(() => new Map(countries.map((country) => [country.code, country])), [countries]);
    const country = useWatch({ control: form.control, name: "country" });
    const slug = useWatch({ control: form.control, name: "slug" });
    const timeZones = countryByCode.get(country)?.timeZones ?? [];

    function chooseCountry(code: string | null) {
        form.setValue("country", code ?? "", { shouldValidate: form.formState.isSubmitted });
        const suggested = code ? suggestTimeZone(code, detectedTimeZone) : undefined;
        form.setValue("timeZone", suggested ?? "", { shouldValidate: form.formState.isSubmitted });
    }

    async function onSubmit(values: CreateChurchInput) {
        const result = await createChurchAction(values);
        if (!result.ok) {
            for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
                form.setError(field as keyof CreateChurchInput, { message: messages?.[0] });
            }
            toast.error(result.error);
            return;
        }
        toast.success(t("created", { name: values.name }));
        setOpen(false);
        setSlugEdited(false);
        form.reset(defaultValues);
    }

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button />}>
                <PlusIcon /> {label}
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("create")}</DialogTitle>
                        <DialogDescription>{t("createDescription")}</DialogDescription>
                    </DialogHeader>
                    <FieldGroup>
                        <Controller
                            name="name"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="church-name">{t("name")}</FieldLabel>
                                    <Input
                                        {...field}
                                        id="church-name"
                                        autoComplete="off"
                                        aria-invalid={fieldState.invalid}
                                        onChange={(event) => {
                                            field.onChange(event);
                                            if (!slugEdited) form.setValue("slug", suggestSlug(event.target.value));
                                        }}
                                    />
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        <Controller
                            name="slug"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="church-slug">{t("slug")}</FieldLabel>
                                    <Input
                                        {...field}
                                        id="church-slug"
                                        autoComplete="off"
                                        spellCheck={false}
                                        aria-invalid={fieldState.invalid}
                                        onChange={(event) => {
                                            setSlugEdited(true);
                                            field.onChange(event);
                                        }}
                                    />
                                    <FieldDescription>{t("slugHint", { url: `${appUrl}/${slug || "…"}` })}</FieldDescription>
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        <Controller
                            name="country"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="church-country">{t("country")}</FieldLabel>
                                    <Combobox
                                        items={countries.map(({ code }) => code)}
                                        value={field.value || null}
                                        onValueChange={(value) => chooseCountry(value ?? null)}
                                        itemToStringLabel={(code: string) => countryByCode.get(code)?.name ?? code}>
                                        <ComboboxInput
                                            id="church-country"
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
                            name="timeZone"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="church-time-zone">{t("timeZone")}</FieldLabel>
                                    <Combobox
                                        items={timeZones}
                                        value={field.value || null}
                                        onValueChange={(value) => field.onChange(value ?? "")}
                                        itemToStringLabel={formatZone}
                                        disabled={timeZones.length === 0}>
                                        <ComboboxInput
                                            id="church-time-zone"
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
                            name="defaultLanguage"
                            control={form.control}
                            render={({ field }) => (
                                <Field>
                                    <FieldLabel htmlFor="church-language">{t("defaultLanguage")}</FieldLabel>
                                    <Select items={localeNames} value={field.value} onValueChange={field.onChange}>
                                        <SelectTrigger id="church-language" className="w-full">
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
                    </FieldGroup>
                    <FieldSet>
                        <FieldLegend>{t("firstAdministrator")}</FieldLegend>
                        <FieldDescription>{t("firstAdministratorHint")}</FieldDescription>
                        <FieldGroup>
                            <Controller
                                name="administratorEmail"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="church-administrator-email">{t("administratorEmail")}</FieldLabel>
                                        <Input
                                            {...field}
                                            id="church-administrator-email"
                                            type="email"
                                            autoComplete="off"
                                            aria-invalid={fieldState.invalid}
                                        />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                            <Controller
                                name="administratorName"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="church-administrator-name">{t("administratorName")}</FieldLabel>
                                        <Input
                                            {...field}
                                            id="church-administrator-name"
                                            autoComplete="off"
                                            aria-invalid={fieldState.invalid}
                                        />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                        </FieldGroup>
                    </FieldSet>
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {form.formState.isSubmitting ? t("creating") : t("create")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
