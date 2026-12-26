"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ChurchSettingsInput, churchSettingsSchema } from "@/features/churches/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { ChurchSettingsFields } from "../../churches/church-settings-fields";
import { updateChurchSettingsAction } from "./actions";

export type ChurchSettingsData = ChurchSettingsInput & {
    id: string;
    slug: string;
    /** In the reader's language */
    countryName: string;
    /** updatedAt (ISO) when the page loaded — sent back for optimistic concurrency */
    version: string;
};

type ChurchSettingsFormProps = {
    church: ChurchSettingsData;
    detectedTimeZone: string | null;
};

const valuesOf = ({ name, country, timeZone, defaultLanguage }: ChurchSettingsData): ChurchSettingsInput => ({
    name,
    country,
    timeZone,
    defaultLanguage,
});

export function ChurchSettingsForm({ church, detectedTimeZone }: ChurchSettingsFormProps) {
    const t = useTranslations("ChurchSettings");
    const common = useTranslations("Common");
    const tChurches = useTranslations("Churches");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => churchSettingsSchema(tValidation), [tValidation]);
    const form = useForm<ChurchSettingsInput>({
        resolver: zodResolver(schema),
        defaultValues: valuesOf(church),
    });
    const page = usePageForm(form, { id: church.id, values: valuesOf(church), version: church.version }, { focus: "name" });

    async function onSubmit(values: ChurchSettingsInput) {
        if (!form.formState.isDirty) {
            toast.success(common("unchanged"));
            return;
        }
        const result = await page.save(
            (version) => call(updateChurchSettingsAction, church.id, values, version),
            ({ version, ...saved }) => ({ values: saved, version }),
        );
        if (!result.ok) return;
        toast.success(t("saved"));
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
                            current={{ code: church.country, name: church.countryName }}
                            detectedTimeZone={detectedTimeZone}
                            idPrefix="church-settings"
                        />
                        <ActionFailure failure={failureOf(form)} current={page.current} />
                    </FieldGroup>
                </CardContent>
                <CardFooter>
                    <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("saving")}>
                        {t("save")}
                    </PendingButton>
                </CardFooter>
            </form>
            {page.question}
        </Card>
    );
}
