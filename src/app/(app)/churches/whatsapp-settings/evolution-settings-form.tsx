"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { evolutionSettingsSchema, updateEvolutionSettingsSchema, type UpdateEvolutionSettings } from "@/features/whatsapp/schemas";
import type { ApiErrorBody } from "@/lib/api/errors";
import type { z } from "zod";

type Settings = z.infer<typeof evolutionSettingsSchema>;

export function EvolutionSettingsForm({ initial }: { initial: Settings }) {
    const t = useTranslations("WhatsApp");
    const tError = useTranslations("Errors");
    const [settings, setSettings] = useState(initial);
    const [pending, startTransition] = useTransition();
    const {
        control,
        register,
        handleSubmit,
        reset,
        setError,
        formState: { errors },
    } = useForm<UpdateEvolutionSettings>({
        resolver: zodResolver(updateEvolutionSettingsSchema),
        defaultValues: { enabled: initial.enabled, serverUrl: initial.serverUrl },
    });

    const submit = handleSubmit((input) => {
        startTransition(async () => {
            try {
                // Use the API because the development server logs Server Action arguments.
                const response = await fetch("/api/v1/instance/whatsapp-providers/evolution", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json", "If-Match": `"${Date.parse(settings.updatedAt)}"` },
                    body: JSON.stringify(input),
                });
                if (!response.ok) {
                    const { error }: ApiErrorBody = await response.json();
                    const key = `codes.${error.code}` as Parameters<typeof tError.has>[0];
                    const details = error.details as { fieldErrors?: { serverUrl?: string[]; apiKey?: string[] } } | undefined;
                    if (details?.fieldErrors?.serverUrl) setError("serverUrl", { type: "server" });
                    if (details?.fieldErrors?.apiKey) setError("apiKey", { type: "server" });
                    toast.error(tError.has(key) ? tError(key) : tError("invalidData"));
                    return;
                }
                const saved = evolutionSettingsSchema.parse(await response.json());
                setSettings(saved);
                reset({ enabled: saved.enabled, serverUrl: saved.serverUrl, apiKey: undefined });
                toast.success(t("saved"));
            } catch {
                toast.error(tError("internal"));
            }
        });
    });

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("evolution")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={submit} key={settings.updatedAt}>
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
                        <Field orientation="horizontal">
                            <Button type="submit" disabled={pending}>
                                {t("save")}
                            </Button>
                        </Field>
                    </FieldGroup>
                </form>
            </CardContent>
        </Card>
    );
}
