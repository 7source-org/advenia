"use client";
import { SafeguardsForm } from "@/components/assistant/safeguards-form";
import { RetentionForm } from "@/components/assistant/retention-form";
import { BudgetForm } from "@/components/assistant/budget-form";
import { INSTANCE_AI, keptBy, type SettingsCard } from "@/components/assistant/settings-card";
import Link from "next/link";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { useAssistantSave } from "@/components/use-assistant-save";
import { type Ref, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Controller, type Control, type FieldPath, type FieldValues, useForm } from "react-hook-form";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { z } from "zod";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import {
    aiSchema,
    changeSchema,
    checks,
    knowledgeIndexSchema,
    purposes,
    type Change,
    type KnowledgeIndexStatus,
} from "@/features/assistant/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import type { ActionResult } from "@/lib/action";
import { failureOf } from "@/lib/form-refusal";
import { KnowledgeIndexCard, KnowledgeQuotaForm } from "./knowledge";

/** The Instance's settings, without what this screen does not show */
type Settings = Omit<z.infer<typeof aiSchema>, "chargeWarning" | "localizedChargeWarning" | "available" | "knowledgeIndex">;
type Profile = Settings["models"][number];
/** Sends a change of the Instance's settings over the version a card gives */
type Send = (change: Change, version: string) => Promise<ActionResult<Settings>>;

const url = "/api/v1/instance/ai";

function Entry<T extends FieldValues>({
    control,
    name,
    label,
    type = "text",
    required = false,
    readOnly = false,
}: {
    control: Control<T>;
    name: FieldPath<T>;
    label: string;
    type?: string;
    required?: boolean;
    readOnly?: boolean;
}) {
    return (
        <Controller
            control={control}
            name={name}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={name}>{label}</FieldLabel>
                    <Input
                        {...field}
                        id={name}
                        type={type}
                        min={type === "number" ? 1 : undefined}
                        required={required}
                        readOnly={readOnly}
                        autoComplete={type === "password" ? "new-password" : "off"}
                        aria-invalid={fieldState.invalid}
                    />
                    <FieldError errors={[fieldState.error]} />
                </Field>
            )}
        />
    );
}

const numbers = ["context", "output", "dimensions"] as const;
type ModelFields = Record<
    "id" | "model" | "url" | "apiKey" | "currency" | "perMillionTokens" | "perAudioMinute" | (typeof numbers)[number],
    string
> & { kind: Profile["kind"] };

const modelFields = (model?: Profile): ModelFields => ({
    id: model?.id ?? "",
    kind: model?.kind ?? "openai",
    model: model?.model ?? "",
    url: model?.url ?? "",
    // Never sent to the browser: empty keeps the one saved
    apiKey: "",
    context: model?.context?.toString() ?? "",
    output: model?.output?.toString() ?? "",
    dimensions: model?.dimensions?.toString() ?? "",
    currency: model?.currency ?? "",
    perMillionTokens: model?.estimate?.perMillionTokens?.toString() ?? "",
    perAudioMinute: model?.estimate?.perAudioMinute?.toString() ?? "",
});

/** A local model's cost estimate, when one was typed (decimals with a point or a comma). */
function estimateOf(typed: ModelFields) {
    const amount = (key: "perMillionTokens" | "perAudioMinute") => {
        const value = typed[key].trim().replace(",", ".");
        return value ? Number(value) : undefined;
    };
    const estimate = { perMillionTokens: amount("perMillionTokens"), perAudioMinute: amount("perAudioMinute") };
    return estimate.perMillionTokens === undefined && estimate.perAudioMinute === undefined ? undefined : estimate;
}

function profile(typed: ModelFields) {
    const numeric = (key: (typeof numbers)[number]) => Number(typed[key].trim()) || undefined;
    return {
        op: "save",
        id: typed.id.trim(),
        kind: typed.kind,
        model: typed.model.trim(),
        apiKey: typed.apiKey.trim() || undefined,
        url: typed.url.trim().replace(/\/+$/, "") || undefined,
        context: numeric("context"),
        output: numeric("output"),
        dimensions: numeric("dimensions"),
        currency: typed.currency.trim().toUpperCase() || undefined,
        estimate: estimateOf(typed),
    };
}

/** Runs `then` at once, or after asking when something typed in the model would be lost */
type ModelFormHandle = { ask: (then: () => void) => void };

/** A new model, or the one being edited: mounted anew for each, and only then. */
function ModelForm({
    ref,
    editing,
    version,
    onSave,
    onAdd,
}: {
    ref: Ref<ModelFormHandle>;
    editing?: Profile;
    version: string;
    onSave: Send;
    onAdd: () => void;
}) {
    const t = useTranslations("AI");
    const common = useTranslations("Common");
    const errors = useTranslations("Errors");
    const providers = { openai: "OpenAI", google: "Google", anthropic: "Anthropic", compatible: t("compatible"), ollama: "Ollama" };
    const form = useForm<ModelFields>({ defaultValues: modelFields(editing) });
    const page = usePageForm(form, { id: INSTANCE_AI, values: modelFields(editing), version }, { focus: editing ? "model" : "id" });
    const { control } = form;
    const { ask } = page;
    useImperativeHandle(ref, () => ({ ask }));

    async function submit(typed: ModelFields) {
        const change = changeSchema.safeParse(profile(typed));
        if (!change.success) return void toast.error(errors("invalidData"));
        await page.save(
            (version) => onSave(change.data, version),
            ({ models, updatedAt }) => ({ values: modelFields(models.find(({ id }) => id === typed.id.trim())), version: updatedAt }),
        );
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t(editing ? "edit" : "add")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit(submit)}>
                    <Entry control={control} name="id" label={t("id")} required readOnly={!!editing} />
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
                    <Entry control={control} name="model" label={t("model")} required />
                    <Entry control={control} name="url" type="url" label={t("url")} />
                    <div>
                        <Entry control={control} name="apiKey" label={t("apiKey")} type="password" />
                        {editing?.hasKey && <p>{t("hasKey")}</p>}
                    </div>
                    {numbers.map((key) => (
                        <Entry key={key} control={control} name={key} label={t(key)} type="number" />
                    ))}
                    <Entry control={control} name="currency" label={t("currency")} />
                    <Entry control={control} name="perMillionTokens" label={t("perMillionTokens")} />
                    <Entry control={control} name="perAudioMinute" label={t("perAudioMinute")} />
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

const groups = ["hosted", "custom"] as const;
const groupLimits = ["concurrency", "seconds"] as const;
type Purpose = (typeof purposes)[number];
type RoutingFields = Record<
    "primary" | Purpose | `${Purpose}Fallbacks` | `${(typeof groups)[number]}-${(typeof groupLimits)[number]}`,
    string
> & { enabled: boolean; localOnly: boolean };
type Routing = Pick<Settings, "enabled" | "localOnly" | "primary" | "routes" | (typeof groups)[number]>;

const routingFields = ({ enabled, localOnly, primary, routes, ...limits }: Routing) =>
    ({
        enabled,
        localOnly,
        primary: primary ?? "",
        ...Object.fromEntries(
            purposes.flatMap((purpose) => [
                [purpose, routes[purpose]?.override ?? ""],
                [`${purpose}Fallbacks`, routes[purpose]?.fallbacks.join(", ") ?? ""],
            ]),
        ),
        ...Object.fromEntries(groups.flatMap((group) => groupLimits.map((key) => [`${group}-${key}`, String(limits[group][key])]))),
    }) as RoutingFields;

function configure(typed: RoutingFields) {
    const limits = (group: (typeof groups)[number]) => ({
        concurrency: Number(typed[`${group}-concurrency`]),
        seconds: Number(typed[`${group}-seconds`]),
    });
    return {
        op: "configure",
        enabled: typed.enabled,
        localOnly: typed.localOnly,
        primary: typed.primary.trim() || null,
        hosted: limits("hosted"),
        custom: limits("custom"),
        routes: Object.fromEntries(
            purposes.map((purpose) => [
                purpose,
                {
                    override: typed[purpose].trim() || null,
                    fallbacks: typed[`${purpose}Fallbacks`]
                        .split(",")
                        .map((alias) => alias.trim())
                        .filter(Boolean),
                },
            ]),
        ),
    };
}

/** Whether the assistant is on, and which model answers each purpose. */
function RoutingForm({ onSave, ...card }: SettingsCard<Routing, Change>) {
    const t = useTranslations("AI");
    const common = useTranslations("Common");
    const errors = useTranslations("Errors");
    const form = useForm<RoutingFields>({ defaultValues: routingFields(card.values) });
    const page = usePageForm(form, { ...card, values: routingFields(card.values) }, { focus: "primary" });
    const { control } = form;

    async function submit(typed: RoutingFields) {
        const change = changeSchema.safeParse(configure(typed));
        if (!change.success) return void toast.error(errors("invalidData"));
        await page.save(
            (version) => onSave(change.data, version),
            ({ values, version }) => ({ values: routingFields(values), version }),
        );
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("routing")}</CardTitle>
            </CardHeader>
            <CardContent>
                <form method="post" className="space-y-4" onSubmit={form.handleSubmit(submit)}>
                    {(["enabled", "localOnly"] as const).map((key) => (
                        <Controller
                            key={key}
                            control={control}
                            name={key}
                            render={({ field: { value, ...field } }) => (
                                <label className="flex items-center gap-2">
                                    <input type="checkbox" {...field} checked={value} />
                                    {t(key)}
                                </label>
                            )}
                        />
                    ))}
                    <Entry control={control} name="primary" label={t("primary")} />
                    <details>
                        <summary className="cursor-pointer">{t("routing")}</summary>
                        <p className="my-3">{t("help")}</p>
                        {purposes.map((purpose) => (
                            <div key={purpose} className="mb-4 grid gap-3 sm:grid-cols-2">
                                <Entry control={control} name={purpose} label={t(purpose)} />
                                <Entry control={control} name={`${purpose}Fallbacks`} label={[t(purpose), t("fallbacks")].join(" · ")} />
                            </div>
                        ))}
                    </details>
                    {groups.map((group) => (
                        <fieldset className="grid gap-3 sm:grid-cols-2" key={group}>
                            <legend className="mb-2 font-medium">{t(group)}</legend>
                            {groupLimits.map((key) => (
                                <Entry key={key} control={control} type="number" required name={`${group}-${key}`} label={t(key)} />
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

const newest = (one: Settings, other: Settings) => (other.updatedAt > one.updatedAt ? other : one);

export function AISettings({ initial, index: initialIndex }: { initial: Settings; index: KnowledgeIndexStatus }) {
    const t = useTranslations("AI");
    const [state, setState] = useState(initial);
    const [index, setIndex] = useState(initialIndex);
    /** The model on the form, a new one without an id; each opening is a form of its own */
    const [open, setOpen] = useState<{ id?: string; opening: number }>({ opening: 0 });
    const modelForm = useRef<ModelFormHandle>(null);
    const [confirm, setConfirm] = useState<Extract<Change, { op: "remove" | "probe" }>>();
    const { busy, save, send } = useAssistantSave();
    const format = useFormatter();
    // The page was read again, after someone else's change
    if (initial.updatedAt > state.updatedAt) setState(initial);
    const edit = (id?: string) => setOpen(({ opening }) => ({ id, opening: opening + 1 }));

    async function saved(body: unknown) {
        const next = aiSchema.parse(body);
        setState((current) => newest(current, next));
        // A change of models, routes or local-only mode can change which index answers or what a switch costs.
        const response = await fetch("/api/v1/instance/ai/knowledge-index").catch(() => null);
        const parsed = knowledgeIndexSchema.safeParse(response?.ok ? await response.json() : null);
        if (parsed.success) setIndex(parsed.data);
    }
    const sendOver: Send = async (change, version) => {
        const result = await send(url, version, change, saved);
        return result.ok ? { ok: true, data: aiSchema.parse(result.data) } : result;
    };
    const confirmed = (change: Change) => sendOver(change, state.updatedAt);
    async function act(change: NonNullable<typeof confirm>) {
        const result = await confirmed(change);
        if (result.ok && change.op === "remove" && change.id === open.id) edit();
        return result;
    }
    async function saveModel(change: Change, version: string) {
        const result = await sendOver(change, version);
        if (result.ok) edit();
        return result;
    }
    const card = { id: INSTANCE_AI, version: state.updatedAt };
    return (
        <div className="max-w-3xl space-y-5">
            <h1 className="type-title">{t("title")}</h1>
            <p>{t("intro")}</p>
            <ModelForm
                key={open.opening}
                ref={modelForm}
                editing={state.models.find(({ id }) => id === open.id)}
                version={state.updatedAt}
                onSave={saveModel}
                onAdd={() => edit()}
            />
            {state.models.map((m) => (
                <Card key={m.id}>
                    <CardHeader>
                        <CardTitle className="break-all">{[m.id, m.model, t(m.local ? "local" : "external")].join(" · ")}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="flex flex-wrap gap-2">
                            {checks.map((check) => (
                                <Button
                                    key={check}
                                    variant="outline"
                                    onClick={() => setConfirm({ op: "probe", id: m.id, check, acceptCharges: true })}>
                                    {[t(check), t(m.passed[check] === undefined ? "untested" : m.passed[check] ? "passed" : "failed")].join(
                                        " · ",
                                    )}
                                </Button>
                            ))}
                        </div>
                        <p>{m.formats.join(", ")}</p>
                        <p>
                            {[
                                [t("context"), m.context ?? m.reportedContext],
                                [t("output"), m.output ?? m.reportedOutput],
                                [t("embedding"), m.vectorSize],
                            ]
                                .filter(([, value]) => value)
                                .map(([label, value]) => [label, format.number(Number(value))].join(" "))
                                .join(" · ")}
                        </p>
                        <div className="flex gap-2">
                            <Button
                                variant="secondary"
                                onClick={() =>
                                    modelForm.current?.ask(() => {
                                        flushSync(() => edit(m.id));
                                        // After the question, which gives the focus back as it goes
                                        queueMicrotask(() => document.getElementById("id")?.focus());
                                    })
                                }>
                                {t("edit")}
                            </Button>
                            <Button variant="outline" onClick={() => setConfirm({ op: "remove", id: m.id })}>
                                {t("remove")}
                            </Button>
                        </div>
                    </CardContent>
                </Card>
            ))}
            <RoutingForm
                {...card}
                values={state}
                onSave={async (change, version) => keptBy(await sendOver(change, version), (saved) => saved)}
            />
            <KnowledgeIndexCard
                status={index}
                busy={busy}
                onReindex={(id) => confirmed({ op: "reindex", id, acceptCost: true })}
                onCancel={() => index.serving && save(url, state.updatedAt, { op: "reindex", id: index.serving, acceptCost: true }, saved)}
            />
            <KnowledgeQuotaForm
                {...card}
                values={state.knowledgeQuota}
                onSave={async (knowledgeQuota, version) =>
                    keptBy(await sendOver({ op: "configure", knowledgeQuota }, version), (saved) => saved.knowledgeQuota)
                }
            />
            <SafeguardsForm
                {...card}
                values={state.safeguards}
                onSave={async (safeguards, version) =>
                    keptBy(await sendOver({ op: "configure", safeguards }, version), (saved) => saved.safeguards)
                }
            />
            <RetentionForm
                {...card}
                values={state.retention}
                onSave={async (retention, version) =>
                    keptBy(await sendOver({ op: "configure", retention }, version), (saved) => saved.retention)
                }
            />
            <BudgetForm
                {...card}
                values={state.usage}
                onSave={async (usage, version) => keptBy(await sendOver({ op: "configure", usage }, version), (saved) => saved.usage)}
            />
            <Link href="/churches/ai/usage" className={buttonVariants({ variant: "outline" })}>
                {t("usageReport")}
            </Link>
            {confirm && (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setConfirm(undefined);
                    }}
                    title={[t(confirm.op === "remove" ? "remove" : confirm.check), confirm.id].join(" · ")}
                    description={confirm.op === "probe" ? t("warning") : undefined}
                    destructive={confirm.op === "remove"}
                    onConfirm={() => act(confirm)}
                />
            )}
        </div>
    );
}
