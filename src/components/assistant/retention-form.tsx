"use client";
import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { SettingField } from "@/components/setting-field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Retention } from "@/features/assistant/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { failureOf } from "@/lib/form-refusal";
import { numberText, optionalNumberText } from "@/lib/number-text";
import type { SettingsCard } from "./settings-card";

const keys = ["messages", "summaries"] as const satisfies (keyof Retention)[];
/** The longest period an Instance may keep either, as the contract allows. */
const instanceCeiling = 3650;

type Entered = Record<keyof Retention, string>;

const enteredFrom = (values: Partial<Retention>) => Object.fromEntries(keys.map((key) => [key, values[key]?.toString() ?? ""])) as Entered;

/**
 * How many days the assistant keeps conversation messages and summaries: the Instance's maximums, or a Church's
 * shorter periods (an empty field follows the Instance, never above it).
 */
export function RetentionForm({
    instance,
    ...card
}: SettingsCard<Partial<Retention>> & {
    /** The Instance's maximums, when a Church shortens them */
    instance?: Retention;
}) {
    const t = useTranslations("AssistantRetention");
    const validation = useTranslations("Validation");
    const resolver = useMemo(() => {
        const days = (key: keyof Retention) =>
            instance
                ? optionalNumberText(validation, { min: 1, max: instance[key], whole: true })
                : numberText(validation, { min: 1, max: instanceCeiling, whole: true });
        return zodResolver(z.object({ messages: days("messages"), summaries: days("summaries") }));
    }, [instance, validation]);
    const form = useForm({ resolver, defaultValues: enteredFrom(card.values) });
    const page = usePageForm(form, { ...card, values: enteredFrom(card.values) }, { focus: "messages" });

    async function submit({ messages, summaries }: Record<keyof Retention, number | null>) {
        const change = { messages: messages ?? undefined, summaries: summaries ?? undefined };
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
                <form method="post" noValidate onSubmit={form.handleSubmit(submit)} className="space-y-4">
                    <div className="grid items-start gap-3 sm:grid-cols-2">
                        {keys.map((key) => (
                            <SettingField
                                key={key}
                                name={key}
                                control={form.control}
                                kind="whole"
                                required={!instance}
                                label={t(key)}
                                placeholder={instance && String(instance[key])}
                                hint={instance ? t("ceiling", { days: instance[key] }) : t("days", { max: instanceCeiling })}
                            />
                        ))}
                    </div>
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
