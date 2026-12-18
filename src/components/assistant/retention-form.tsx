"use client";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { retention as retentionSchema, type Retention } from "@/features/assistant/schemas";

const keys = ["messages", "summaries"] as const satisfies (keyof Retention)[];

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
    const errors = useTranslations("Errors");
    const id = useId();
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
                    onSubmit={(event) => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        const entered = Object.fromEntries(
                            keys.flatMap((key) => {
                                const value = String(data.get(key) ?? "").trim();
                                return value ? [[key, Number(value)]] : [];
                            }),
                        );
                        const parsed = (instance ? retentionSchema.partial() : retentionSchema).safeParse(entered);
                        if (!parsed.success || keys.some((key) => instance && (parsed.data[key] ?? 0) > instance[key]))
                            toast.error(errors("codes.AI_RETENTION_CEILING"));
                        else onSave(parsed.data);
                    }}>
                    <fieldset disabled={busy} className="space-y-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                            {keys.map((key) => (
                                <Field key={key}>
                                    <FieldLabel htmlFor={id + key}>{t(key)}</FieldLabel>
                                    <Input
                                        id={id + key}
                                        name={key}
                                        type="number"
                                        inputMode="numeric"
                                        required={!instance}
                                        min={1}
                                        max={instance ? instance[key] : 3650}
                                        defaultValue={values[key] ?? ""}
                                        placeholder={instance ? String(instance[key]) : undefined}
                                        aria-describedby={id + key + "-help"}
                                    />
                                    <FieldDescription id={id + key + "-help"}>
                                        {instance ? t("ceiling", { days: instance[key] }) : t("days")}
                                    </FieldDescription>
                                </Field>
                            ))}
                        </div>
                        <Button type="submit" className="hover:bg-primary hover:underline">
                            {t("save")}
                        </Button>
                    </fieldset>
                </form>
            </CardContent>
        </Card>
    );
}
