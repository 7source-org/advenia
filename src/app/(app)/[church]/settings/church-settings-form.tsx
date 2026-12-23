"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ChurchSettingsInput, churchSettingsSchema } from "@/features/churches/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { localeNames } from "@/i18n/config";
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
    // Read-only, the settings are text: a disabled form would only be harder to read
    if (!canEdit) return <ChurchSettingsSummary church={church} countries={countries} />;
    return <EditableChurchSettings church={church} countries={countries} detectedTimeZone={detectedTimeZone} />;
}

function ChurchSettingsSummary({ church, countries }: Pick<ChurchSettingsFormProps, "church" | "countries">) {
    const t = useTranslations("ChurchSettings");
    const tChurches = useTranslations("Churches");
    const rows = [
        [tChurches("name"), church.name],
        [tChurches("country"), countries.find((country) => country.code === church.country)?.name ?? church.country],
        [tChurches("timeZone"), church.timeZone.replaceAll("_", " ")],
        [tChurches("defaultLanguage"), localeNames[church.defaultLanguage]],
    ];

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("settingsTitle")}</CardTitle>
                <CardDescription>{t("readOnly")}</CardDescription>
            </CardHeader>
            <CardContent>
                <dl className="grid gap-4 sm:grid-cols-[auto_1fr] sm:gap-x-6">
                    {rows.map(([term, value]) => (
                        <div key={term} className="contents">
                            <dt className="text-muted-foreground text-sm">{term}</dt>
                            <dd className="text-sm font-medium">{value}</dd>
                        </div>
                    ))}
                </dl>
            </CardContent>
        </Card>
    );
}

function EditableChurchSettings({ church, countries, detectedTimeZone }: Omit<ChurchSettingsFormProps, "canEdit">) {
    const t = useTranslations("ChurchSettings");
    const tChurches = useTranslations("Churches");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const router = useRouter();
    const schema = useMemo(() => churchSettingsSchema(tValidation), [tValidation]);
    const form = useForm<ChurchSettingsInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: church.name, country: church.country, timeZone: church.timeZone, defaultLanguage: church.defaultLanguage },
    });

    async function onSubmit(values: ChurchSettingsInput) {
        const result = await call(updateChurchSettingsAction, church.id, values, church.version);
        if (!result.ok) {
            for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
                form.setError(field as keyof ChurchSettingsInput, { message: messages?.[0] });
            }
            toastFailure(result);
            return;
        }
        toast.success(t("saved"));
        form.reset(values);
        // New version, and the Church's language may have changed for whoever follows it
        router.refresh();
    }

    return (
        <Card className="max-w-xl">
            <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="flex flex-col gap-6">
                <CardHeader>
                    <CardTitle>{t("settingsTitle")}</CardTitle>
                </CardHeader>
                <CardContent>
                    <FieldGroup>
                        <Controller
                            name="name"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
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
                        />
                    </FieldGroup>
                </CardContent>
                <CardFooter>
                    <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("saving")}>
                        {t("save")}
                    </PendingButton>
                </CardFooter>
            </form>
        </Card>
    );
}
