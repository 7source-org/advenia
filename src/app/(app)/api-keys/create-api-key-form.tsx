"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { API_KEY_ACCESS, API_KEY_EXPIRATIONS, type CreateApiKeyInput, createApiKeySchema } from "@/features/api-keys/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { createApiKeyAction } from "./actions";

const expirationLabelKey = {
    "30": "expiration30",
    "90": "expiration90",
    "365": "expiration365",
    never: "expirationNever",
} as const;

export function CreateApiKeyForm({ onCreated }: { onCreated: (key: string) => void }) {
    const t = useTranslations("ApiKeys");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => createApiKeySchema(tValidation), [tValidation]);
    const form = useForm<CreateApiKeyInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: "", expiresInDays: "90", access: "write" },
    });
    useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });
    const accessItems = { read: t("accessRead"), write: t("accessWrite") };
    const expirationItems = Object.fromEntries(API_KEY_EXPIRATIONS.map((value) => [value, t(expirationLabelKey[value])]));

    async function onSubmit(values: CreateApiKeyInput) {
        const result = await call(createApiKeyAction, values);
        if (!result.ok) return applyRefusal(form, result);
        onCreated(result.data.key);
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
            <FieldGroup>
                <Controller
                    name="name"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="api-key-name">{t("name")}</FieldLabel>
                            <Input {...field} id="api-key-name" autoComplete="off" aria-invalid={fieldState.invalid} />
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
                <Controller
                    name="expiresInDays"
                    control={form.control}
                    render={({ field }) => (
                        <Field>
                            <FieldLabel htmlFor="api-key-expiration">{t("expiration")}</FieldLabel>
                            <Select items={expirationItems} value={field.value} onValueChange={field.onChange}>
                                <SelectTrigger id="api-key-expiration" className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {API_KEY_EXPIRATIONS.map((value) => (
                                        <SelectItem key={value} value={value}>
                                            {expirationItems[value]}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </Field>
                    )}
                />
                <Controller
                    name="access"
                    control={form.control}
                    render={({ field }) => (
                        <Field>
                            <FieldLabel htmlFor="api-key-access">{t("access")}</FieldLabel>
                            <Select items={accessItems} value={field.value} onValueChange={field.onChange}>
                                <SelectTrigger id="api-key-access" className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {API_KEY_ACCESS.map((value) => (
                                        <SelectItem key={value} value={value}>
                                            {accessItems[value]}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </Field>
                    )}
                />
            </FieldGroup>
            <FormDialogFooter submitLabel={t("create")} pendingLabel={t("creating")} failure={failureOf(form)} />
        </form>
    );
}
