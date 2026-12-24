"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CheckIcon, CopyIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ActionFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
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

export function CreateApiKeyDialog() {
    const t = useTranslations("ApiKeys");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const [open, setOpen] = useState(false);
    const [createdKey, setCreatedKey] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const schema = useMemo(() => createApiKeySchema(tValidation), [tValidation]);
    const form = useForm<CreateApiKeyInput>({
        resolver: zodResolver(schema),
        defaultValues: { name: "", expiresInDays: "90", access: "write" },
    });
    const accessItems = { read: t("accessRead"), write: t("accessWrite") };
    const expirationItems = Object.fromEntries(API_KEY_EXPIRATIONS.map((value) => [value, t(expirationLabelKey[value])]));

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (!next) {
            // The key is gone for good once the dialog closes
            form.reset();
            setCreatedKey(null);
            setCopied(false);
        }
    }

    async function onSubmit(values: CreateApiKeyInput) {
        const result = await call(createApiKeyAction, values);
        if (!result.ok) return applyRefusal(form, result);
        setCreatedKey(result.data.key);
    }

    async function copy() {
        if (!createdKey) return;
        await navigator.clipboard.writeText(createdKey);
        setCopied(true);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button />}>
                <PlusIcon /> {t("new")}
            </DialogTrigger>
            <DialogContent>
                {createdKey ? (
                    <>
                        <DialogHeader>
                            <DialogTitle>{t("createdTitle")}</DialogTitle>
                            <DialogDescription>{t("createdDescription")}</DialogDescription>
                        </DialogHeader>
                        <div className="flex gap-2">
                            <Input readOnly value={createdKey} aria-label={t("columnKey")} className="font-mono" />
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
                            <DialogDescription>{t("description")}</DialogDescription>
                        </DialogHeader>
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
