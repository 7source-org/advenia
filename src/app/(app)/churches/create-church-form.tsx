"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MinistryCatalogChecklist } from "@/app/(app)/[church]/ministries/ministry-catalog-checklist";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { type CreateChurchInput, createChurchSchema } from "@/features/churches/schemas";
import { suggestSlug } from "@/features/churches/slug";
import { MINISTRY_CATALOG_KEYS } from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { isLocale } from "@/i18n/config";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { createChurchAction } from "./actions";
import { ChurchSettingsFields } from "./church-settings-fields";
import type { CreateChurchFormProps } from "./create-church-dialog";

/** A new Church from scratch: its settings, its first administrator and the default Ministries it starts with. */
export function CreateChurchForm({ detectedTimeZone, appUrl, ministryCatalog }: CreateChurchFormProps) {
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
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    const slug = useWatch({ control: form.control, name: "slug" });
    const defaultLanguage = useWatch({ control: form.control, name: "defaultLanguage" });

    async function onSubmit(values: CreateChurchInput) {
        const result = await call(createChurchAction, values);
        if (!result.ok)
            return applyRefusal(form, result, { CHURCH_SLUG_TAKEN: "slug", CHURCH_SLUG_RESERVED: "slug", CHURCH_SLUG_INVALID: "slug" });
        toast.success(t("created", { name: values.name }));
        close();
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
                                    if (!slugEdited) form.setValue("slug", suggestSlug(event.target.value), { shouldDirty: true });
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
                <ChurchSettingsFields form={form} detectedTimeZone={detectedTimeZone} idPrefix="church" />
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
                                    spellCheck={false}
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
            <FormDialogFooter
                submitLabel={t("create")}
                pendingLabel={t("creating")}
                failure={failureOf(form)}
                pending={form.formState.isSubmitting}
            />
        </form>
    );
}
