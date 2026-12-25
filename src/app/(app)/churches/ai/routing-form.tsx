"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useMemo } from "react";
import { type Control, Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import type { SettingsCard } from "@/components/assistant/settings-card";
import { PendingButton } from "@/components/pending-button";
import { SettingField, SettingSwitch } from "@/components/setting-field";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Change, purposes, type Purpose } from "@/features/assistant/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { failureOf } from "@/lib/form-refusal";
import { numberText } from "@/lib/number-text";
import type { Settings } from "./model-form";

const groups = ["hosted", "custom"] as const;
const groupLimits = { concurrency: 100, seconds: 600 } as const;
type GroupLimit = keyof typeof groupLimits;
const limitKeys = Object.keys(groupLimits) as GroupLimit[];

type Routing = Pick<Settings, "enabled" | "localOnly" | "primary" | "routes" | (typeof groups)[number]>;
type LimitField = `${(typeof groups)[number]}-${GroupLimit}`;
/** A model is its alias, and none is an empty text */
type RoutingFields = Record<"primary" | Purpose | LimitField, string> &
    Record<`${Purpose}Fallbacks`, string[]> & { enabled: boolean; localOnly: boolean };

const routingFields = ({ enabled, localOnly, primary, routes, ...limits }: Routing) =>
    ({
        enabled,
        localOnly,
        primary: primary ?? "",
        ...Object.fromEntries(
            purposes.flatMap((purpose) => [
                [purpose, routes[purpose]?.override ?? ""],
                [`${purpose}Fallbacks`, routes[purpose]?.fallbacks ?? []],
            ]),
        ),
        ...Object.fromEntries(groups.flatMap((group) => limitKeys.map((key) => [`${group}-${key}`, String(limits[group][key])]))),
    }) as RoutingFields;

function routingSchema(t: ReturnType<typeof useTranslations<"AI">>, validation: ReturnType<typeof useTranslations<"Validation">>) {
    const limit = (key: GroupLimit) => numberText(validation, { min: 1, max: groupLimits[key], whole: true });
    const alias = z.string();
    const chain = z.array(z.string()).max(10, t("invalid.fallbacks", { max: 10 }));
    return z.object({
        enabled: z.boolean(),
        localOnly: z.boolean(),
        primary: alias,
        conversation: alias,
        conversationFallbacks: chain,
        summary: alias,
        summaryFallbacks: chain,
        complex: alias,
        complexFallbacks: chain,
        transcription: alias,
        transcriptionFallbacks: chain,
        embedding: alias,
        embeddingFallbacks: chain,
        "hosted-concurrency": limit("concurrency"),
        "hosted-seconds": limit("seconds"),
        "custom-concurrency": limit("concurrency"),
        "custom-seconds": limit("seconds"),
    }) satisfies z.ZodType<unknown, RoutingFields>;
}

const configure = (typed: z.output<ReturnType<typeof routingSchema>>): Extract<Change, { op: "configure" }> => ({
    op: "configure",
    enabled: typed.enabled,
    localOnly: typed.localOnly,
    primary: typed.primary || null,
    hosted: { concurrency: typed["hosted-concurrency"], seconds: typed["hosted-seconds"] },
    custom: { concurrency: typed["custom-concurrency"], seconds: typed["custom-seconds"] },
    routes: Object.fromEntries(
        purposes.map((purpose) => [purpose, { override: typed[purpose] || null, fallbacks: typed[`${purpose}Fallbacks`] }]),
    ),
});

type RoutingControl = Control<RoutingFields, unknown, unknown>;

/** Chooses among the saved models: one or none, or several in the order they are chosen. */
function ModelSelect({
    control,
    name,
    label,
    none,
    models,
}: {
    control: RoutingControl;
    name: "primary" | Purpose | `${Purpose}Fallbacks`;
    label: string;
    /** What choosing no model means */
    none: string;
    models: string[];
}) {
    const id = useId();
    return (
        <Controller
            control={control as Control<RoutingFields>}
            name={name}
            render={({ field, fieldState }) => {
                const trigger = (
                    <SelectTrigger ref={field.ref} id={id} className="w-full" aria-invalid={fieldState.invalid} onBlur={field.onBlur}>
                        <SelectValue>{(value: string | string[]) => (value.length ? [value].flat().join(", ") : none)}</SelectValue>
                    </SelectTrigger>
                );
                const options = models.map((model) => (
                    <SelectItem key={model} value={model}>
                        {model}
                    </SelectItem>
                ));
                return (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={id}>{label}</FieldLabel>
                        {Array.isArray(field.value) ? (
                            <Select multiple value={field.value} onValueChange={field.onChange}>
                                {trigger}
                                <SelectContent>{options}</SelectContent>
                            </Select>
                        ) : (
                            <Select value={field.value} onValueChange={field.onChange}>
                                {trigger}
                                <SelectContent>
                                    <SelectItem value="">{none}</SelectItem>
                                    {options}
                                </SelectContent>
                            </Select>
                        )}
                        <FieldError errors={[fieldState.error]} />
                    </Field>
                );
            }}
        />
    );
}

/** Whether the assistant is on, and which of the saved models answers each purpose. */
export function RoutingForm({ onSave, models, ...card }: SettingsCard<Routing, Change> & { models: string[] }) {
    const t = useTranslations("AI");
    const common = useTranslations("Common");
    const validation = useTranslations("Validation");
    const resolver = useMemo(() => zodResolver(routingSchema(t, validation)), [t, validation]);
    const form = useForm({ resolver, defaultValues: routingFields(card.values) });
    const page = usePageForm(
        form,
        { ...card, values: routingFields(card.values) },
        { focus: "primary", fieldOfCode: { AI_UNVERIFIED: "enabled" } },
    );
    const { control } = form;

    async function submit(typed: Parameters<typeof configure>[0]) {
        await page.save(
            (version) => onSave(configure(typed), version),
            ({ values, version }) => ({ values: routingFields(values), version }),
        );
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("routing")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" noValidate className="space-y-4" onSubmit={form.handleSubmit(submit)}>
                    <SettingSwitch control={control} name="enabled" label={t("enabled")} />
                    <SettingSwitch control={control} name="localOnly" label={t("localOnly")} />
                    <ModelSelect control={control} name="primary" label={t("primary")} none={t("noModel")} models={models} />
                    <details>
                        <summary className="cursor-pointer">{t("routing")}</summary>
                        <p className="my-3">{t("help")}</p>
                        {purposes.map((purpose) => (
                            <div key={purpose} className="mb-4 grid gap-3 sm:grid-cols-2">
                                <ModelSelect control={control} name={purpose} label={t(purpose)} none={t("primaryModel")} models={models} />
                                <ModelSelect
                                    control={control}
                                    name={`${purpose}Fallbacks`}
                                    label={[t(purpose), t("fallbacks")].join(" · ")}
                                    none={t("noModel")}
                                    models={models}
                                />
                            </div>
                        ))}
                    </details>
                    {groups.map((group) => (
                        <fieldset className="grid items-start gap-3 sm:grid-cols-2" key={group}>
                            <legend className="mb-2 font-medium">{t(group)}</legend>
                            {limitKeys.map((key) => (
                                <SettingField
                                    key={key}
                                    control={control}
                                    kind="whole"
                                    required
                                    name={`${group}-${key}` as LimitField}
                                    label={t(key)}
                                />
                            ))}
                        </fieldset>
                    ))}
                    <ActionFailure failure={failureOf(form)} current={page.current} />
                    <PendingButton
                        className="hover:bg-primary hover:underline"
                        type="submit"
                        pending={form.formState.isSubmitting}
                        pendingLabel={common("saving")}>
                        {t("apply")}
                    </PendingButton>
                </form>
                {page.question}
            </CardContent>
        </Card>
    );
}
