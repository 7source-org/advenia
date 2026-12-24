"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CheckIcon, CopyIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ActionFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type WebhookEndpointFormValues, type WebhookEndpointInput, webhookEndpointInputSchema } from "@/features/webhooks/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { WEBHOOK_EVENT_TYPES } from "@/lib/webhooks/events";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { createWebhookAction } from "./actions";
import { EventLabel } from "./event-label";

export function CreateWebhookDialog({ churchId }: { churchId: string }) {
    const t = useTranslations("Webhooks");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const [open, setOpen] = useState(false);
    const [secret, setSecret] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const schema = useMemo(() => webhookEndpointInputSchema(tValidation), [tValidation]);
    const form = useForm<WebhookEndpointFormValues, unknown, WebhookEndpointInput>({
        resolver: zodResolver(schema),
        defaultValues: { url: "", description: "", events: [] },
    });

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (!next) {
            // The secret is gone for good once the dialog closes
            form.reset();
            setSecret(null);
            setCopied(false);
        }
    }

    async function onSubmit(values: WebhookEndpointInput) {
        const result = await call(createWebhookAction, churchId, values);
        if (!result.ok) return applyRefusal(form, result, { WEBHOOK_URL_NOT_ALLOWED: "url" });
        setSecret(result.data.secret);
    }

    async function copy() {
        if (!secret) return;
        await navigator.clipboard.writeText(secret);
        setCopied(true);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button />}>
                <PlusIcon /> {t("new")}
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                {secret ? (
                    <>
                        <DialogHeader>
                            <DialogTitle>{t("createdTitle")}</DialogTitle>
                            <DialogDescription>{t("createdDescription")}</DialogDescription>
                        </DialogHeader>
                        <div className="flex gap-2">
                            <Input readOnly value={secret} aria-label={t("secret")} className="font-mono" />
                            <Button variant="outline" size="icon" onClick={copy} aria-label={copied ? t("copied") : t("copy")}>
                                {copied ? <CheckIcon /> : <CopyIcon />}
                            </Button>
                        </div>
                        <DialogFooter>
                            <Button onClick={() => handleOpenChange(false)}>{t("done")}</Button>
                        </DialogFooter>
                    </>
                ) : (
                    <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                        <DialogHeader>
                            <DialogTitle>{t("new")}</DialogTitle>
                            <DialogDescription>{t("newDescription")}</DialogDescription>
                        </DialogHeader>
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
                                            placeholder="https://"
                                            autoComplete="off"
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
                                                        field.onChange(
                                                            checked ? [...field.value, type] : field.value.filter((e) => e !== type),
                                                        )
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
                        <ActionFailure failure={failureOf(form)} />
                        <DialogFooter>
                            <Button type="submit" disabled={form.formState.isSubmitting}>
                                {form.formState.isSubmitting ? t("creating") : t("create")}
                            </Button>
                        </DialogFooter>
                    </form>
                )}
            </DialogContent>
        </Dialog>
    );
}
