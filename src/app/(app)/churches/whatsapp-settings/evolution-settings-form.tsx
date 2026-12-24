"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiRequest } from "@/hooks/use-api-request";
import { evolutionSettingsSchema, updateEvolutionSettingsSchema, type UpdateEvolutionSettings } from "@/features/whatsapp/schemas";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import type { z } from "zod";

type Settings = z.infer<typeof evolutionSettingsSchema>;

export function EvolutionSettingsForm({ initial }: { initial: Settings }) {
    const t = useTranslations("WhatsApp");
    const request = useApiRequest();
    const [settings, setSettings] = useState(initial);
    const [pending, startTransition] = useTransition();
    const form = useForm<UpdateEvolutionSettings>({
        resolver: zodResolver(updateEvolutionSettingsSchema),
        defaultValues: { enabled: initial.enabled, serverUrl: initial.serverUrl },
    });
    const {
        control,
        register,
        handleSubmit,
        reset,
        formState: { errors },
    } = form;

    const submit = handleSubmit((input) => {
        startTransition(async () => {
            // Use the API because the development server logs Server Action arguments.
            const result = await request<unknown>("/api/v1/instance/whatsapp-providers/evolution", {
                method: "PATCH",
                version: settings.updatedAt,
                body: input,
            });
            if (!result.ok) return applyRefusal(form, result);
            const saved = evolutionSettingsSchema.parse(result.data);
            setSettings(saved);
            // An empty text empties the field; `undefined` would leave the saved key in it
            reset({ enabled: saved.enabled, serverUrl: saved.serverUrl, apiKey: "" });
            toast.success(t("saved"));
        });
    });

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("evolution")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={submit}>
                    <FieldGroup>
                        <Field data-invalid={!!errors.serverUrl}>
                            <FieldLabel htmlFor="evolution-url">{t("serverUrl")}</FieldLabel>
                            <Input
                                id="evolution-url"
                                aria-invalid={!!errors.serverUrl}
                                type="url"
                                {...register("serverUrl", { setValueAs: (value: string | null | undefined) => value?.trim() || null })}
                            />
                            {errors.serverUrl && <FieldError>{t("invalidUrl")}</FieldError>}
                        </Field>
                        <Field data-invalid={!!errors.apiKey}>
                            <FieldLabel htmlFor="evolution-key">{t("apiKey")}</FieldLabel>
                            <Input
                                id="evolution-key"
                                aria-invalid={!!errors.apiKey}
                                aria-describedby="evolution-key-help"
                                {...register("apiKey", { setValueAs: (value: string | null | undefined) => value?.trim() || undefined })}
                                type="password"
                                autoComplete="new-password"
                            />
                            <FieldDescription id="evolution-key-help">{t(settings.hasApiKey ? "keySaved" : "keyNeeded")}</FieldDescription>
                            {errors.apiKey && <FieldError>{t("invalidKey")}</FieldError>}
                        </Field>
                        <Field orientation="horizontal">
                            <Controller
                                control={control}
                                name="enabled"
                                render={({ field }) => (
                                    <Checkbox
                                        id="evolution-enabled"
                                        aria-labelledby="evolution-enabled-label"
                                        checked={field.value === true}
                                        onCheckedChange={(checked) => field.onChange(checked === true)}
                                        onBlur={field.onBlur}
                                        ref={field.ref}
                                    />
                                )}
                            />
                            <FieldLabel id="evolution-enabled-label" htmlFor="evolution-enabled">
                                {t("enableEvolution")}
                            </FieldLabel>
                        </Field>
                        <ActionFailure failure={failureOf(form)} />
                        <Field orientation="horizontal">
                            <PendingButton type="submit" pending={pending}>
                                {t("save")}
                            </PendingButton>
                        </Field>
                    </FieldGroup>
                </form>
            </CardContent>
        </Card>
    );
}
