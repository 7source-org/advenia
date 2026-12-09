"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { evolutionSettingsSchema } from "@/features/whatsapp/schemas";
import type { ApiErrorBody } from "@/lib/api/errors";
import type { z } from "zod";

type Settings = z.infer<typeof evolutionSettingsSchema>;

export function EvolutionSettingsForm({ initial }: { initial: Settings }) {
    const t = useTranslations("WhatsApp");
    const tError = useTranslations("Errors");
    const [settings, setSettings] = useState(initial);
    const [enabled, setEnabled] = useState(initial.enabled);
    const [pending, startTransition] = useTransition();
    const [errors, setErrors] = useState<{ serverUrl?: boolean; apiKey?: boolean }>({});

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const serverUrl = String(data.get("serverUrl") ?? "").trim();
        const apiKey = String(data.get("apiKey") ?? "").trim();
        startTransition(async () => {
            try {
                // Use the API because the development server logs Server Action arguments.
                const response = await fetch("/api/v1/instance/whatsapp-providers/evolution", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json", "If-Match": `"${Date.parse(settings.updatedAt)}"` },
                    body: JSON.stringify({ enabled, serverUrl: serverUrl || null, ...(apiKey && { apiKey }) }),
                });
                if (!response.ok) {
                    const { error }: ApiErrorBody = await response.json();
                    const key = `codes.${error.code}` as Parameters<typeof tError.has>[0];
                    const details = error.details as { fieldErrors?: { serverUrl?: string[]; apiKey?: string[] } } | undefined;
                    setErrors({ serverUrl: !!details?.fieldErrors?.serverUrl, apiKey: !!details?.fieldErrors?.apiKey });
                    toast.error(tError.has(key) ? tError(key) : tError("invalidData"));
                    return;
                }
                setSettings(evolutionSettingsSchema.parse(await response.json()));
                setErrors({});
                toast.success(t("saved"));
            } catch {
                toast.error(tError("internal"));
            }
        });
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("evolution")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={submit} key={settings.updatedAt}>
                    <FieldGroup>
                        <Field data-invalid={errors.serverUrl}>
                            <FieldLabel htmlFor="evolution-url">{t("serverUrl")}</FieldLabel>
                            <Input
                                id="evolution-url"
                                aria-invalid={errors.serverUrl}
                                name="serverUrl"
                                type="url"
                                defaultValue={settings.serverUrl ?? ""}
                            />
                            {errors.serverUrl && <FieldError>{t("invalidUrl")}</FieldError>}
                        </Field>
                        <Field data-invalid={errors.apiKey}>
                            <FieldLabel htmlFor="evolution-key">{t("apiKey")}</FieldLabel>
                            <Input
                                id="evolution-key"
                                aria-invalid={errors.apiKey}
                                aria-describedby="evolution-key-help"
                                name="apiKey"
                                type="password"
                                autoComplete="new-password"
                            />
                            <FieldDescription id="evolution-key-help">{t(settings.hasApiKey ? "keySaved" : "keyNeeded")}</FieldDescription>
                            {errors.apiKey && <FieldError>{t("invalidKey")}</FieldError>}
                        </Field>
                        <Field orientation="horizontal">
                            <Checkbox
                                id="evolution-enabled"
                                aria-labelledby="evolution-enabled-label"
                                checked={enabled}
                                onCheckedChange={(checked) => setEnabled(checked === true)}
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
