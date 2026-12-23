"use client";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ceilings, safeguards as safeguardsSchema, type Safeguards } from "@/features/assistant/schemas";

const groups = [
    { label: "steps", keys: ["taskBatch", "taskMaximum"] },
    { label: "limits", keys: ["messagesPerMinute", "transcriptionsPerMinute", "concurrentTasks"] },
    { label: "caps", keys: ["maxCharacters", "maxAudioSeconds", "maxAudioMegabytes"] },
    { label: "abuse", keys: ["abuseThreshold", "abuseWindowMinutes", "abuseBlockMinutes"] },
] as const satisfies { label: string; keys: (keyof Safeguards)[] }[];
const bounds = safeguardsSchema.shape;

/**
 * The per-Link safeguards: the Instance's ceilings and defaults, or a Church's own values (an empty field follows the
 * Instance; the operational limits and caps never go above it).
 */
export function SafeguardsForm({
    values,
    instance,
    busy,
    onSave,
}: {
    values: Partial<Safeguards>;
    /** The Instance's safeguards, when a Church sets its own */
    instance?: Safeguards;
    busy: boolean;
    onSave: (safeguards: Partial<Safeguards>) => void;
}) {
    const t = useTranslations("AssistantSafeguards");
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
                            groups
                                .flatMap((group) => group.keys)
                                .flatMap((key) => {
                                    const value = String(data.get(key) ?? "").trim();
                                    return value ? [[key, Number(value)]] : [];
                                }),
                        );
                        const parsed = (instance ? safeguardsSchema.partial() : safeguardsSchema).safeParse(entered);
                        if (!parsed.success) toast.error(errors("invalidData"));
                        else onSave(parsed.data);
                    }}>
                    <fieldset disabled={busy} className="space-y-5">
                        {groups
                            .filter((group) => !instance || group.label !== "steps")
                            .map((group) => (
                                <fieldset key={group.label} className="grid gap-3 sm:grid-cols-3">
                                    <legend className="mb-2 font-medium">{t(group.label)}</legend>
                                    {group.keys.map((key) => {
                                        const capped = instance && (ceilings as readonly string[]).includes(key);
                                        return (
                                            <Field key={key}>
                                                <FieldLabel htmlFor={id + key}>{t(key)}</FieldLabel>
                                                <Input
                                                    id={id + key}
                                                    name={key}
                                                    type="number"
                                                    inputMode="numeric"
                                                    required={!instance}
                                                    min={bounds[key].minValue ?? 1}
                                                    max={capped ? instance[key] : (bounds[key].maxValue ?? undefined)}
                                                    defaultValue={values[key] ?? ""}
                                                    placeholder={instance ? String(instance[key]) : undefined}
                                                    aria-describedby={instance ? id + key + "-instance" : undefined}
                                                />
                                                {instance && (
                                                    <FieldDescription id={id + key + "-instance"}>
                                                        {t(capped ? "ceiling" : "instanceDefault", { value: instance[key] })}
                                                    </FieldDescription>
                                                )}
                                            </Field>
                                        );
                                    })}
                                </fieldset>
                            ))}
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
