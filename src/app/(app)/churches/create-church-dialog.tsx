"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MinistryCatalogChecklist, type MinistryCatalogOption } from "@/app/(app)/[church]/ministries/ministry-catalog-checklist";
import { ActionFailure } from "@/components/action-failure";
import { type CreateChurchInput, createChurchSchema } from "@/features/churches/schemas";
import { suggestSlug } from "@/features/churches/slug";
import { MINISTRY_CATALOG_KEYS } from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { type Locale, isLocale } from "@/i18n/config";
import type { CountryOption } from "@/i18n/countries";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { ImportChurchForm } from "./import-church-form";
import { createChurchAction } from "./actions";
import { ChurchSettingsFields } from "./church-settings-fields";

type CreateChurchDialogProps = {
    /** Every country, sorted by name in the reader's language, with its time zones */
    countries: CountryOption[];
    /** The browser's time zone (preselected when it belongs to the chosen country) */
    detectedTimeZone: string | null;
    /** Base URL shown in the slug hint */
    appUrl: string;
    /** The default Ministries, named in each language (the checklist follows the chosen default language) */
    ministryCatalog: Record<Locale, MinistryCatalogOption[]>;
    label: string;
    /** Largest export accepted, in MB */
    importMaxSizeMb: number;
};

/** A new Church, from scratch or brought from another Instance by its export. */
export function CreateChurchDialog({ label, importMaxSizeMb, ...form }: CreateChurchDialogProps) {
    const t = useTranslations("Churches");
    const [open, setOpen] = useState(false);
    const [origin, setOrigin] = useState<"scratch" | "import">("scratch");
    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button />}>
                <PlusIcon /> {label}
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{t("create")}</DialogTitle>
                    <DialogDescription>{origin === "import" ? t("import.description") : t("createDescription")}</DialogDescription>
                </DialogHeader>
                <Tabs value={origin} onValueChange={setOrigin}>
                    <TabsList aria-label={t("origin")}>
                        <TabsTrigger value="scratch">{t("fromScratch")}</TabsTrigger>
                        <TabsTrigger value="import">{t("fromExport")}</TabsTrigger>
                    </TabsList>
                    <TabsContent value="scratch" keepMounted className="pt-4">
                        <CreateChurchForm {...form} onCreated={() => setOpen(false)} />
                    </TabsContent>
                    <TabsContent value="import" keepMounted className="pt-4">
                        <ImportChurchForm maxSizeMb={importMaxSizeMb} appUrl={form.appUrl} onStarted={() => setOpen(false)} />
                    </TabsContent>
                </Tabs>
            </DialogContent>
        </Dialog>
    );
}

type CreateChurchFormProps = Omit<CreateChurchDialogProps, "label" | "importMaxSizeMb"> & { onCreated: () => void };

function CreateChurchForm({ countries, detectedTimeZone, appUrl, ministryCatalog, onCreated }: CreateChurchFormProps) {
    const t = useTranslations("Churches");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const locale = useLocale();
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
        // A new Church starts with every default Ministry ticked
        defaultMinistries: [...MINISTRY_CATALOG_KEYS],
    };
    const form = useForm<CreateChurchInput>({ resolver: zodResolver(schema), defaultValues });

    const slug = useWatch({ control: form.control, name: "slug" });
    const defaultLanguage = useWatch({ control: form.control, name: "defaultLanguage" });

    async function onSubmit(values: CreateChurchInput) {
        const result = await call(createChurchAction, values);
        if (!result.ok)
            return applyRefusal(form, result, { CHURCH_SLUG_TAKEN: "slug", CHURCH_SLUG_RESERVED: "slug", CHURCH_SLUG_INVALID: "slug" });
        toast.success(t("created", { name: values.name }));
        onCreated();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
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
                <ChurchSettingsFields form={form} countries={countries} detectedTimeZone={detectedTimeZone} idPrefix="church" />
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
                                <Input {...field} id="church-administrator-name" autoComplete="off" aria-invalid={fieldState.invalid} />
                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                            </Field>
                        )}
                    />
                </FieldGroup>
            </FieldSet>
            <Controller
                name="defaultMinistries"
                control={form.control}
                render={({ field, fieldState }) => (
                    <FieldSet data-invalid={fieldState.invalid}>
                        <FieldLegend>{t("defaultMinistries")}</FieldLegend>
                        <FieldDescription>{t("defaultMinistriesHint")}</FieldDescription>
                        <MinistryCatalogChecklist
                            options={ministryCatalog[isLocale(defaultLanguage) ? defaultLanguage : "en"]}
                            value={field.value ?? []}
                            onChange={field.onChange}
                            idPrefix="church-ministry"
                        />
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </FieldSet>
                )}
            />
            <ActionFailure failure={failureOf(form)} />
            <DialogFooter>
                <Button type="submit" disabled={form.formState.isSubmitting}>
                    {form.formState.isSubmitting ? t("creating") : t("create")}
                </Button>
            </DialogFooter>
        </form>
    );
}
