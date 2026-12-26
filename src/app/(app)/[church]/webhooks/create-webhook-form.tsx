"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type WebhookEndpointFormValues, type WebhookEndpointInput, webhookEndpointInputSchema } from "@/features/webhooks/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { WEBHOOK_EVENT_TYPES } from "@/lib/webhooks/events";
import { createWebhookAction } from "./actions";
import { EventLabel } from "./event-label";

export function CreateWebhookForm({ churchId, onCreated }: { churchId: string; onCreated: (secret: string) => void }) {
    const t = useTranslations("Webhooks");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => webhookEndpointInputSchema(tValidation), [tValidation]);
    const form = useForm<WebhookEndpointFormValues, unknown, WebhookEndpointInput>({
        resolver: zodResolver(schema),
        defaultValues: { url: "", description: "", events: [] },
    });
    useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function onSubmit(values: WebhookEndpointInput) {
        const result = await call(createWebhookAction, churchId, values);
        if (!result.ok) return applyRefusal(form, result, { WEBHOOK_URL_NOT_ALLOWED: "url" });
        onCreated(result.data.secret);
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
            <FieldGroup>
                <Controller
                    name="url"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="webhook-url">{t("url")}</FieldLabel>
                            <Input
                                {...field}
                                id="webhook-url"
                                type="url"
                                placeholder={t("urlPlaceholder")}
                                autoComplete="off"
                                spellCheck={false}
                                aria-invalid={fieldState.invalid}
                            />
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
                <Controller
                    name="description"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="webhook-description">{t("descriptionLabel")}</FieldLabel>
                            <Input
                                {...field}
                                value={field.value ?? ""}
                                id="webhook-description"
                                autoComplete="off"
                                aria-invalid={fieldState.invalid}
                            />
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
                <Controller
                    name="events"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <FieldSet data-invalid={fieldState.invalid}>
                            <FieldLegend variant="label">{t("events")}</FieldLegend>
                            {WEBHOOK_EVENT_TYPES.map((type, index) => (
                                <Field key={type} orientation="horizontal">
                                    {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                                    <Checkbox
                                        ref={index === 0 ? field.ref : undefined}
                                        id={`webhook-event-${type}`}
                                        aria-labelledby={`webhook-event-${type}-label`}
                                        checked={field.value.includes(type)}
                                        onCheckedChange={(checked) =>
                                            field.onChange(checked ? [...field.value, type] : field.value.filter((e) => e !== type))
                                        }
                                    />
                                    <FieldLabel
                                        id={`webhook-event-${type}-label`}
                                        htmlFor={`webhook-event-${type}`}
                                        className="font-normal">
                                        <EventLabel type={type} />
                                    </FieldLabel>
                                </Field>
                            ))}
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </FieldSet>
                    )}
                />
            </FieldGroup>
            <FormDialogFooter submitLabel={t("create")} pendingLabel={t("creating")} failure={failureOf(form)} />
        </form>
    );
}
