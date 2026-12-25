"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { SettingField } from "@/components/setting-field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ceilings, safeguards as safeguardsSchema, type Safeguards } from "@/features/assistant/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { failureOf } from "@/lib/form-refusal";
import { numberText, optionalNumberText } from "@/lib/number-text";
import type { SettingsCard } from "./settings-card";

const groups = [
    { label: "steps", keys: ["taskBatch", "taskMaximum"] },
    { label: "limits", keys: ["messagesPerMinute", "transcriptionsPerMinute", "concurrentTasks"] },
    { label: "caps", keys: ["maxCharacters", "maxAudioSeconds", "maxAudioMegabytes"] },
    { label: "abuse", keys: ["abuseThreshold", "abuseWindowMinutes", "abuseBlockMinutes"] },
] as const satisfies { label: string; keys: (keyof Safeguards)[] }[];
const bounds = safeguardsSchema.shape;
const isCeiling = (key: keyof Safeguards) => (ceilings as readonly string[]).includes(key);
const keys = groups.flatMap((group): readonly (keyof Safeguards)[] => group.keys);

type Entered = Record<keyof Safeguards, string>;

type Shown = { key: keyof Safeguards; capped: boolean };

const typedSchema = (shown: Shown[], instance: Safeguards | undefined, validation: ReturnType<typeof useTranslations<"Validation">>) =>
    z.object(
        Object.fromEntries(
            shown.map(({ key, capped }) => {
                const { minValue, maxValue } = bounds[key];
                const limits = { min: minValue!, max: capped ? instance![key] : maxValue!, whole: true };
                return [key, instance ? optionalNumberText(validation, limits) : numberText(validation, limits)];
            }),
        ),
    ) as unknown as z.ZodType<Partial<Record<keyof Safeguards, number | null>>, Entered>;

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
    const validation = useTranslations("Validation");
    const resolver = useMemo(() => {
        const shown = keys
            .filter((key) => !instance || (key !== "taskBatch" && key !== "taskMaximum"))
            .map((key) => ({ key, capped: !!instance && isCeiling(key) }));
        return zodResolver(typedSchema(shown, instance, validation));
    }, [instance, validation]);
    const form = useForm({ resolver, defaultValues: enteredFrom(card.values) });
    const page = usePageForm(form, { ...card, values: enteredFrom(card.values) }, { focus: instance ? "messagesPerMinute" : "taskBatch" });

    async function submit(typed: Partial<Record<keyof Safeguards, number | null>>) {
        const change = Object.fromEntries(Object.entries(typed).filter(([, value]) => value !== null)) as Partial<Safeguards>;
        await page.save(
            (version) => card.onSave(change, version),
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
                <form method="post" noValidate onSubmit={form.handleSubmit(submit)} className="space-y-5">
                    {groups
                        .filter((group) => !instance || group.label !== "steps")
                        .map((group) => (
                            <fieldset key={group.label} className="grid items-start gap-3 sm:grid-cols-3">
                                <legend className="mb-2 font-medium">{t(group.label)}</legend>
                                {group.keys.map((key) => (
                                    <SettingField
                                        key={key}
                                        name={key}
                                        control={form.control}
                                        kind="whole"
                                        required={!instance}
                                        label={t(key)}
                                        placeholder={instance && String(instance[key])}
                                        hint={instance && t(isCeiling(key) ? "ceiling" : "instanceDefault", { value: instance[key] })}
                                    />
                                ))}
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
