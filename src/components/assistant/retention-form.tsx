"use client";
import { useId, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { Retention } from "@/features/assistant/schemas";

const keys = ["messages", "summaries"] as const satisfies (keyof Retention)[];
/** The longest period an Instance may keep either, as the contract allows. */
const instanceCeiling = 3650;

type Entered = Record<keyof Retention, string>;

/**
 * How many days the assistant keeps conversation messages and summaries: the Instance's maximums, or a Church's
 * shorter periods (an empty field follows the Instance, never above it).
 */
export function RetentionForm({
    values,
    instance,
    busy,
    onSave,
}: {
    values: Partial<Retention>;
    /** The Instance's maximums, when a Church shortens them */
    instance?: Retention;
    busy: boolean;
    onSave: (retention: Partial<Retention>) => void;
}) {
    const t = useTranslations("AssistantRetention");
    const id = useId();
    const schema = useMemo(() => {
        const days = (key: keyof Retention) => {
            const max = instance ? instance[key] : instanceCeiling;
            return z
                .string()
                .trim()
                .refine((value) => (instance && value === "") || (/^\d+$/.test(value) && +value >= 1 && +value <= max), {
                    message: t("invalid", { max }),
                });
        };
        return z.object({ messages: days("messages"), summaries: days("summaries") });
    }, [instance, t]);
    const form = useForm<Entered>({
        resolver: zodResolver(schema),
        defaultValues: Object.fromEntries(keys.map((key) => [key, values[key]?.toString() ?? ""])) as Entered,
    });
    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("title")}
                </CardTitle>
                <CardDescription>{t(instance ? "churchDescription" : "instanceDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form
                    method="post"
                    noValidate
                    onSubmit={form.handleSubmit((entered) =>
                        onSave(Object.fromEntries(keys.flatMap((key) => (entered[key] ? [[key, Number(entered[key])]] : [])))),
                    )}>
                    <fieldset disabled={busy} className="space-y-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                            {keys.map((key) => (
                                <Controller
                                    key={key}
                                    name={key}
                                    control={form.control}
                                    render={({ field, fieldState }) => (
                                        <Field data-invalid={fieldState.invalid}>
                                            <FieldLabel htmlFor={id + key}>{t(key)}</FieldLabel>
                                            <Input
                                                {...field}
                                                id={id + key}
                                                type="number"
                                                inputMode="numeric"
                                                min={1}
                                                max={instance ? instance[key] : instanceCeiling}
                                                placeholder={instance ? String(instance[key]) : undefined}
                                                aria-invalid={fieldState.invalid}
                                                aria-describedby={id + key + "-help"}
                                            />
                                            <FieldDescription id={id + key + "-help"}>
                                                {instance ? t("ceiling", { days: instance[key] }) : t("days")}
                                            </FieldDescription>
                                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                        </Field>
                                    )}
                                />
                            ))}
                        </div>
                    </fieldset>
                    {/* Outside the fieldset, whose disabling would take the focus from it */}
                    <PendingButton type="submit" pending={busy} className="mt-4 hover:bg-primary hover:underline">
                        {t("save")}
                    </PendingButton>
                </form>
            </CardContent>
        </Card>
    );
}
