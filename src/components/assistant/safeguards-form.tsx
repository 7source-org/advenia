"use client";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ceilings, safeguards as safeguardsSchema, type Safeguards } from "@/features/assistant/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { failureOf } from "@/lib/form-refusal";
import type { SettingsCard } from "./settings-card";

const groups = [
    { label: "steps", keys: ["taskBatch", "taskMaximum"] },
    { label: "limits", keys: ["messagesPerMinute", "transcriptionsPerMinute", "concurrentTasks"] },
    { label: "caps", keys: ["maxCharacters", "maxAudioSeconds", "maxAudioMegabytes"] },
    { label: "abuse", keys: ["abuseThreshold", "abuseWindowMinutes", "abuseBlockMinutes"] },
] as const satisfies { label: string; keys: (keyof Safeguards)[] }[];
const bounds = safeguardsSchema.shape;
const keys = groups.flatMap((group): readonly (keyof Safeguards)[] => group.keys);

type Entered = Record<keyof Safeguards, string>;

const enteredFrom = (values: Partial<Safeguards>) => Object.fromEntries(keys.map((key) => [key, values[key]?.toString() ?? ""])) as Entered;

/**
 * The per-Link safeguards: the Instance's ceilings and defaults, or a Church's own values (an empty field follows the
 * Instance; the operational limits and caps never go above it).
 */
export function SafeguardsForm({
    instance,
    ...card
}: SettingsCard<Partial<Safeguards>> & {
    /** The Instance's safeguards, when a Church sets its own */
    instance?: Safeguards;
}) {
    const t = useTranslations("AssistantSafeguards");
    const errors = useTranslations("Errors");
    const id = useId();
    const form = useForm<Entered>({ defaultValues: enteredFrom(card.values) });
    const page = usePageForm(form, { ...card, values: enteredFrom(card.values) }, { focus: "messagesPerMinute" });

    async function submit(typed: Entered) {
        const entered = Object.fromEntries(keys.flatMap((key) => (typed[key].trim() ? [[key, Number(typed[key])]] : [])));
        const parsed = (instance ? safeguardsSchema.partial() : safeguardsSchema).safeParse(entered);
        if (!parsed.success) return void toast.error(errors("invalidData"));
        await page.save(
            (version) => card.onSave(parsed.data, version),
            ({ values, version }) => ({ values: enteredFrom(values), version }),
        );
    }

    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("title")}
                </CardTitle>
                <CardDescription>{t(instance ? "churchDescription" : "instanceDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={form.handleSubmit(submit)} className="space-y-5">
                    {groups
                        .filter((group) => !instance || group.label !== "steps")
                        .map((group) => (
                            <fieldset key={group.label} className="grid gap-3 sm:grid-cols-3">
                                <legend className="mb-2 font-medium">{t(group.label)}</legend>
                                {group.keys.map((key) => {
                                    const capped = instance && (ceilings as readonly string[]).includes(key);
                                    return (
                                        <Controller
                                            key={key}
                                            name={key}
                                            control={form.control}
                                            render={({ field }) => (
                                                <Field>
                                                    <FieldLabel htmlFor={id + key}>{t(key)}</FieldLabel>
                                                    <Input
                                                        {...field}
                                                        id={id + key}
                                                        type="number"
                                                        inputMode="numeric"
                                                        required={!instance}
                                                        min={bounds[key].minValue ?? 1}
                                                        max={capped ? instance[key] : (bounds[key].maxValue ?? undefined)}
                                                        placeholder={instance ? String(instance[key]) : undefined}
                                                        aria-describedby={instance ? id + key + "-instance" : undefined}
                                                    />
                                                    {instance && (
                                                        <FieldDescription id={id + key + "-instance"}>
                                                            {t(capped ? "ceiling" : "instanceDefault", { value: instance[key] })}
                                                        </FieldDescription>
                                                    )}
                                                </Field>
                                            )}
                                        />
                                    );
                                })}
                            </fieldset>
                        ))}
                    <ActionFailure failure={failureOf(form)} current={page.current} />
                    <PendingButton type="submit" pending={form.formState.isSubmitting} className="hover:bg-primary hover:underline">
                        {t("save")}
                    </PendingButton>
                </form>
                {page.question}
            </CardContent>
        </Card>
    );
}
