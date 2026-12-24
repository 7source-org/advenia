"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiRequest } from "@/hooks/use-api-request";
import { metaSettingsSchema, updateMetaSettingsSchema, type UpdateMetaSettings } from "@/features/whatsapp/schemas";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import type { z } from "zod";

type Settings = z.infer<typeof metaSettingsSchema>;
const ids = ["businessAccountId", "phoneNumberId"] as const;
const secrets = [
    ["accessToken", "hasAccessToken"],
    ["appSecret", "hasAppSecret"],
    ["verifyToken", "hasVerifyToken"],
] as const;
const keep = (value: string | null | undefined) => value?.trim() || undefined;

export function MetaSettingsForm({ initial }: { initial: Settings }) {
    const t = useTranslations("WhatsApp");
    const tValidation = useTranslations("Validation");
    const request = useApiRequest();
    const [settings, setSettings] = useState(initial);
    const [pending, startTransition] = useTransition();
    const router = useRouter();
    const defaults = (from: Settings) => ({
        enabled: from.enabled,
        businessAccountId: from.businessAccountId,
        phoneNumberId: from.phoneNumberId,
    });
    const form = useForm<UpdateMetaSettings>({ resolver: zodResolver(updateMetaSettingsSchema), defaultValues: defaults(initial) });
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
            const result = await request<unknown>("/api/v1/instance/whatsapp-providers/meta", {
                method: "PATCH",
                version: settings.updatedAt,
                body: input,
            });
            if (!result.ok) return applyRefusal(form, result);
            const saved = metaSettingsSchema.parse(result.data);
            setSettings(saved);
            // An empty text empties the field; without it the saved secret would stay there
            reset({ ...defaults(saved), accessToken: "", appSecret: "", verifyToken: "" });
            toast.success(t("saved"));
            // Saved credentials change which templates can be submitted
            router.refresh();
        });
    });

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("meta")}</CardTitle>
                {settings.displayPhoneNumber && (
                    <CardDescription>{t("senderNumber", { number: settings.displayPhoneNumber })}</CardDescription>
                )}
            </CardHeader>
            <CardContent className="space-y-4">
                {settings.incidentAt && (
                    <p role="alert" className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                        {t("metaIncident")}
                    </p>
                )}
                <form method="post" onSubmit={submit}>
                    <FieldGroup>
                        {ids.map((field) => (
                            <Field key={field} data-invalid={!!errors[field]}>
                                <FieldLabel htmlFor={`meta-${field}`}>{t(field)}</FieldLabel>
                                <Input
                                    id={`meta-${field}`}
                                    inputMode="numeric"
                                    aria-invalid={!!errors[field]}
                                    {...register(field, { setValueAs: (value: string | null | undefined) => value?.trim() || null })}
                                />
                                {errors[field] && <FieldError>{t("invalidMetaId")}</FieldError>}
                            </Field>
                        ))}
                        {secrets.map(([field, saved]) => (
                            <Field key={field} data-invalid={!!errors[field]}>
                                <FieldLabel htmlFor={`meta-${field}`}>{t(field)}</FieldLabel>
                                <Input
                                    id={`meta-${field}`}
                                    type="password"
                                    autoComplete="new-password"
                                    aria-invalid={!!errors[field]}
                                    aria-describedby={`meta-${field}-help`}
                                    {...register(field, { setValueAs: keep })}
                                />
                                <FieldDescription id={`meta-${field}-help`}>
                                    {t(settings[saved] ? "secretSaved" : "secretNeeded")}
                                </FieldDescription>
                                {errors[field] && <FieldError>{tValidation("invalid")}</FieldError>}
                            </Field>
                        ))}
                        <Field>
                            <FieldLabel htmlFor="meta-webhook-url">{t("webhookUrl")}</FieldLabel>
                            <Input id="meta-webhook-url" readOnly value={settings.webhookUrl} aria-describedby="meta-webhook-help" />
                            <FieldDescription id="meta-webhook-help">{t("webhookHelp")}</FieldDescription>
                        </Field>
                        <Field orientation="horizontal">
                            <Controller
                                control={control}
                                name="enabled"
                                render={({ field }) => (
                                    <Checkbox
                                        id="meta-enabled"
                                        aria-labelledby="meta-enabled-label"
                                        checked={field.value === true}
                                        onCheckedChange={(checked) => field.onChange(checked === true)}
                                        onBlur={field.onBlur}
                                        ref={field.ref}
                                    />
                                )}
                            />
                            <FieldLabel id="meta-enabled-label" htmlFor="meta-enabled">
                                {t("enableMeta")}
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
