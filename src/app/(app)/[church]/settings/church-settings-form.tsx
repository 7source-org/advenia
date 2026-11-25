"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ChurchSettingsInput, churchSettingsSchema } from "@/features/churches/schemas";
import type { CountryOption } from "@/i18n/countries";
import { ChurchSettingsFields } from "../../churches/church-settings-fields";
import { updateChurchSettingsAction } from "./actions";

export type ChurchSettingsData = ChurchSettingsInput & {
    id: string;
    slug: string;
    /** updatedAt (ISO) when the page loaded — sent back for optimistic concurrency */
    version: string;
};

type ChurchSettingsFormProps = {
    church: ChurchSettingsData;
    countries: CountryOption[];
    detectedTimeZone: string | null;
    /** false: shown read-only (an Instance administrator who isn't one of the Church's administrators) */
    canEdit: boolean;
};

export function ChurchSettingsForm({ church, countries, detectedTimeZone, canEdit }: ChurchSettingsFormProps) {
    const t = useTranslations("ChurchSettings");
    const tChurches = useTranslations("Churches");
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    const schema = useMemo(() => churchSettingsSchema(tValidation), [tValidation]);
    const form = useForm<ChurchSettingsInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: church.name, country: church.country, timeZone: church.timeZone, defaultLanguage: church.defaultLanguage },
        disabled: !canEdit,
    });

    async function onSubmit(values: ChurchSettingsInput) {
        const result = await updateChurchSettingsAction(church.id, values, church.version);
        if (!result.ok) {
            for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
                form.setError(field as keyof ChurchSettingsInput, { message: messages?.[0] });
            }
            toast.error(result.error);
            return;
        }
        toast.success(t("saved"));
        form.reset(values);
        // New version, and the Church's language may have changed for whoever follows it
        router.refresh();
    }

    return (
        <Card className="max-w-xl">
            <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="flex flex-col gap-6">
                <CardHeader>
                    <CardTitle>{t("settingsTitle")}</CardTitle>
                    {!canEdit && <CardDescription>{t("readOnly")}</CardDescription>}
                </CardHeader>
                <CardContent>
                    <FieldGroup>
                        <Controller
                            name="name"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid} data-disabled={!canEdit}>
                                    <FieldLabel htmlFor="church-settings-name">{tChurches("name")}</FieldLabel>
                                    <Input {...field} id="church-settings-name" autoComplete="off" aria-invalid={fieldState.invalid} />
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        <ChurchSettingsFields
                            form={form}
                            countries={countries}
                            detectedTimeZone={detectedTimeZone}
                            idPrefix="church-settings"
                            disabled={!canEdit}
                        />
                    </FieldGroup>
                </CardContent>
                {canEdit && (
                    <CardFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {form.formState.isSubmitting ? t("saving") : t("save")}
                        </Button>
                    </CardFooter>
                )}
            </form>
        </Card>
    );
}
