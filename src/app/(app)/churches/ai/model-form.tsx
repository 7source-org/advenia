"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useFormatter, useTranslations } from "next-intl";
import { type Ref, useImperativeHandle, useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { INSTANCE_AI } from "@/components/assistant/settings-card";
import { PendingButton } from "@/components/pending-button";
import { SettingField } from "@/components/setting-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type aiSchema, type Change, currencyCode, kinds, modelSettings } from "@/features/assistant/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import type { ActionResult } from "@/lib/action";
import { failureOf } from "@/lib/form-refusal";
import { numberAsTyped, optionalNumberText } from "@/lib/number-text";

/** The Instance's settings, without what this screen does not show */
export type Settings = Omit<z.infer<typeof aiSchema>, "chargeWarning" | "localizedChargeWarning" | "available" | "knowledgeIndex">;
type Model = Settings["models"][number];
/** Sends a change of the Instance's settings over the version a card gives */
export type Send = (change: Change, version: string) => Promise<ActionResult<Settings>>;

const tokenLimits = ["context", "output", "dimensions"] as const;
const estimates = ["perMillionTokens", "perAudioMinute"] as const;
type ModelFields = Record<
    "id" | "model" | "url" | "apiKey" | "currency" | (typeof tokenLimits)[number] | (typeof estimates)[number],
    string
> & { kind: Model["kind"] };

const modelFields = (model: Model | undefined, format: ReturnType<typeof useFormatter>): ModelFields => ({
    id: model?.id ?? "",
    kind: model?.kind ?? "openai",
    model: model?.model ?? "",
    url: model?.url ?? "",
    // Never sent to the browser: empty keeps the one saved
    apiKey: "",
    context: numberAsTyped(model?.context, format),
    output: numberAsTyped(model?.output, format),
    dimensions: numberAsTyped(model?.dimensions, format),
    currency: model?.currency ?? "",
    perMillionTokens: numberAsTyped(model?.estimate?.perMillionTokens, format),
    perAudioMinute: numberAsTyped(model?.estimate?.perAudioMinute, format),
});

const accepts = (schema: z.ZodType, value: string) => value === "" || schema.safeParse(value).success;

/** Who has an address of its own; the others have theirs in the service */
const hasAddress = (kind: Model["kind"]) => kind === "compatible" || kind === "ollama";
/** Told together with the errors of the other fields, which would otherwise come first */
const onUrl = { path: ["url"], when: () => true };

/** Reads what was typed into the contract's change. Each field has its own error, and all of them show at once. */
function modelSchema(
    t: ReturnType<typeof useTranslations<"AI">>,
    budget: ReturnType<typeof useTranslations<"AssistantBudget">>,
    validation: ReturnType<typeof useTranslations<"Validation">>,
) {
    const { shape } = modelSettings;
    const name = (key: "id" | "model") =>
        z
            .string()
            .trim()
            .min(1, validation("required"))
            .refine((value) => accepts(shape[key], value), t(`invalid.${key}`));
    const count = (max: number) => optionalNumberText(validation, { min: 1, max, whole: true });
    const cost = optionalNumberText(validation, { min: 0, max: 1000000000 });
    return z
        .object({
            id: name("id"),
            kind: z.enum(kinds),
            model: name("model"),
            url: z.string().transform((typed) => typed.trim().replace(/\/+$/, "")),
            apiKey: z
                .string()
                .trim()
                .max(4096, validation("maxLength", { max: 4096 })),
            context: count(100000000),
            output: count(100000000),
            dimensions: count(4000),
            currency: z
                .string()
                .trim()
                .toUpperCase()
                .refine((value) => accepts(currencyCode, value), budget("rateCodeInvalid")),
            perMillionTokens: cost,
            perAudioMinute: cost,
        })
        .refine(({ kind, url }) => !hasAddress(kind) || url, { ...onUrl, error: t("invalid.urlNeeded") })
        .refine(({ kind, url }) => hasAddress(kind) || !url, { ...onUrl, error: t("invalid.urlUnused") })
        .refine(({ kind, url }) => !hasAddress(kind) || accepts(shape.url, url), { ...onUrl, error: t("invalid.url") })
        .transform(({ apiKey, url, context, output, dimensions, currency, perMillionTokens, perAudioMinute, ...model }) => ({
            op: "save" as const,
            ...model,
            apiKey: apiKey || undefined,
            url: url || undefined,
            context: context ?? undefined,
            output: output ?? undefined,
            dimensions: dimensions ?? undefined,
            currency: currency || undefined,
            // A local model's cost estimate, when one was typed
            estimate:
                perMillionTokens === null && perAudioMinute === null
                    ? undefined
                    : { perMillionTokens: perMillionTokens ?? undefined, perAudioMinute: perAudioMinute ?? undefined },
        }));
}

export type ModelFormHandle = {
    /** Runs `then` at once, or after asking when something typed in the model would be lost */
    ask: (then: () => void) => void;
    /** Puts the focus on the first field */
    focus: () => void;
};

/** A new model, or the one being edited: mounted anew for each, and only then. */
export function ModelForm({
    ref,
    editing,
    version,
    onSave,
    onAdd,
}: {
    ref: Ref<ModelFormHandle>;
    editing?: Model;
    version: string;
    onSave: Send;
    onAdd: () => void;
}) {
    const t = useTranslations("AI");
    const common = useTranslations("Common");
    const budget = useTranslations("AssistantBudget");
    const validation = useTranslations("Validation");
    const format = useFormatter();
    const providers = { openai: "OpenAI", google: "Google", anthropic: "Anthropic", compatible: t("compatible"), ollama: "Ollama" };
    const resolver = useMemo(() => zodResolver(modelSchema(t, budget, validation)), [t, budget, validation]);
    const form = useForm({ resolver, defaultValues: modelFields(editing, format) });
    const page = usePageForm(form, { id: INSTANCE_AI, values: modelFields(editing, format), version }, { focus: editing ? "model" : "id" });
    const { control } = form;
    const { ask } = page;
    useImperativeHandle(ref, () => ({ ask, focus: () => form.setFocus("id") }));

    async function submit(change: Extract<Change, { op: "save" }>) {
        await page.save(
            (version) => onSave(change, version),
            ({ models, updatedAt }) => ({
                values: modelFields(
                    models.find(({ id }) => id === change.id),
                    format,
                ),
                version: updatedAt,
            }),
        );
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t(editing ? "edit" : "add")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" noValidate className="grid items-start gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit(submit)}>
                    <SettingField control={control} name="id" kind="code" label={t("id")} required readOnly={!!editing} />
                    <Controller
                        control={control}
                        name="kind"
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor="kind">{t("kind")}</FieldLabel>
                                <Select items={providers} value={field.value} onValueChange={field.onChange}>
                                    <SelectTrigger ref={field.ref} id="kind" aria-invalid={fieldState.invalid}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {Object.entries(providers).map(([kind, label]) => (
                                            <SelectItem value={kind} key={kind}>
                                                {label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <FieldError errors={[fieldState.error]} />
                            </Field>
                        )}
                    />
                    <SettingField control={control} name="model" kind="code" label={t("model")} required />
                    <SettingField control={control} name="url" kind="url" label={t("url")} />
                    <SettingField
                        control={control}
                        name="apiKey"
                        kind="secret"
                        label={t("apiKey")}
                        hint={editing?.hasKey ? t("hasKey") : undefined}
                    />
                    {tokenLimits.map((key) => (
                        <SettingField key={key} control={control} name={key} kind="whole" label={t(key)} />
                    ))}
                    <SettingField control={control} name="currency" kind="code" autoCapitalize="characters" label={t("currency")} />
                    {estimates.map((key) => (
                        <SettingField key={key} control={control} name={key} kind="decimal" label={t(key)} />
                    ))}
                    <div className="empty:hidden sm:col-span-2">
                        <ActionFailure failure={failureOf(form)} current={page.current} />
                    </div>
                    <PendingButton
                        className="hover:bg-primary hover:underline"
                        type="submit"
                        pending={form.formState.isSubmitting}
                        pendingLabel={common("saving")}>
                        {t("save")}
                    </PendingButton>
                    {editing && (
                        <Button type="button" variant="outline" onClick={() => ask(onAdd)}>
                            {t("add")}
                        </Button>
                    )}
                </form>
                {page.question}
            </CardContent>
        </Card>
    );
}
