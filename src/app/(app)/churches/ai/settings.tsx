"use client";
import { SafeguardsForm } from "@/components/assistant/safeguards-form";
import { RetentionForm } from "@/components/assistant/retention-form";
import { BudgetForm } from "@/components/assistant/budget-form";
import Link from "next/link";
import { useAssistantSave } from "@/components/use-assistant-save";
import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { z } from "zod";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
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
import { KnowledgeIndexCard, KnowledgeQuotaForm } from "./knowledge";
type Settings = z.infer<typeof aiSchema>;
type Profile = Settings["models"][number];
function Entry({
    name,
    label,
    value,
    type = "text",
    required = false,
    readOnly = false,
}: {
    name: string;
    label: string;
    value?: string | number | null;
    type?: string;
    required?: boolean;
    readOnly?: boolean;
}) {
    return (
        <Field>
            <FieldLabel htmlFor={name}>{label}</FieldLabel>
            <Input
                id={name}
                name={name}
                type={type}
                min={type === "number" ? 1 : undefined}
                required={required}
                readOnly={readOnly}
                defaultValue={value ?? ""}
                autoComplete={type === "password" ? "new-password" : "off"}
            />
        </Field>
    );
}
const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
/** A local model's cost estimate, when one was typed (decimals with a point or a comma). */
function estimateOf(data: FormData) {
    const amount = (key: string) => {
        const value = text(data, key).replace(",", ".");
        return value ? Number(value) : undefined;
    };
    const estimate = { perMillionTokens: amount("perMillionTokens"), perAudioMinute: amount("perAudioMinute") };
    return estimate.perMillionTokens === undefined && estimate.perAudioMinute === undefined ? undefined : estimate;
}
function profile(data: FormData) {
    const numeric = (key: string) => Number(text(data, key)) || undefined;
    return {
        op: "save",
        id: text(data, "id"),
        kind: text(data, "kind"),
        model: text(data, "model"),
        apiKey: text(data, "apiKey") || undefined,
        url: text(data, "url").replace(/\/+$/, "") || undefined,
        context: numeric("context"),
        output: numeric("output"),
        dimensions: numeric("dimensions"),
        currency: text(data, "currency").toUpperCase() || undefined,
        estimate: estimateOf(data),
    };
}
function configure(data: FormData) {
    const limits = (group: string) => ({
        concurrency: Number(data.get(group + "concurrency")),
        seconds: Number(data.get(group + "seconds")),
    });
    return {
        op: "configure",
        enabled: data.has("enabled"),
        localOnly: data.has("localOnly"),
        primary: text(data, "primary") || null,
        hosted: limits("hosted"),
        custom: limits("custom"),
        routes: Object.fromEntries(
            purposes.map((p) => [
                p,
                {
                    override: text(data, p) || null,
                    fallbacks: text(data, p + "fallbacks")
                        .split(",")
                        .map((v) => v.trim())
                        .filter(Boolean),
                },
            ]),
        ),
    };
}
export function AISettings({ initial, index: initialIndex }: { initial: Settings; index: KnowledgeIndexStatus }) {
    const t = useTranslations("AI");
    const errors = useTranslations("Errors");
    const [state, setState] = useState(initial);
    const [index, setIndex] = useState(initialIndex);
    const [editing, setEditing] = useState<Profile>();
    const [confirm, setConfirm] = useState<Extract<Change, { op: "remove" | "probe" }>>();
    const providers = { openai: "OpenAI", google: "Google", anthropic: "Anthropic", compatible: t("compatible"), ollama: "Ollama" };
    const { busy, save, send } = useAssistantSave();
    const format = useFormatter();
    async function saved(body: unknown) {
        setState(aiSchema.parse(body));
        setEditing(undefined);
        // A change of models, routes or local-only mode can change which index answers or what a switch costs.
        const response = await fetch("/api/v1/instance/ai/knowledge-index").catch(() => null);
        const parsed = knowledgeIndexSchema.safeParse(response?.ok ? await response.json() : null);
        if (parsed.success) setIndex(parsed.data);
    }
    function submit(value: unknown) {
        const change = changeSchema.safeParse(value);
        if (change.success) save("/api/v1/instance/ai", state.updatedAt, change.data, saved);
        else toast.error(errors("invalidData"));
    }
    const confirmed = (change: Change) => send("/api/v1/instance/ai", state.updatedAt, change, saved);
    return (
        <div className="max-w-3xl space-y-5">
            <h1 className="type-title">{t("title")}</h1>
            <p>{t("intro")}</p>
            <fieldset disabled={busy} aria-busy={busy} className="min-w-0 space-y-5">
                <Card>
                    <CardHeader>
                        <CardTitle>{t(editing ? "edit" : "add")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <form
                            key={state.updatedAt + editing?.id}
                            method="post"
                            className="grid gap-4 sm:grid-cols-2"
                            onSubmit={(event) => {
                                event.preventDefault();
                                submit(profile(new FormData(event.currentTarget)));
                            }}>
                            <Entry name="id" label={t("id")} required readOnly={!!editing} value={editing?.id} />
                            <Field>
                                <FieldLabel htmlFor="kind">{t("kind")}</FieldLabel>
                                <Select name="kind" items={providers} defaultValue={editing?.kind ?? "openai"}>
                                    <SelectTrigger id="kind">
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
                            </Field>
                            <Entry name="model" label={t("model")} value={editing?.model} required />
                            <Entry name="url" type="url" label={t("url")} value={editing?.url} />
                            <div>
                                <Entry name="apiKey" label={t("apiKey")} type="password" />
                                {editing?.hasKey && <p>{t("hasKey")}</p>}
                            </div>
                            {(["context", "output", "dimensions"] as const).map((key) => (
                                <Entry key={key} name={key} label={t(key)} type="number" value={editing?.[key]} />
                            ))}
                            <Entry name="currency" label={t("currency")} value={editing?.currency} />
                            <Entry name="perMillionTokens" label={t("perMillionTokens")} value={editing?.estimate?.perMillionTokens} />
                            <Entry name="perAudioMinute" label={t("perAudioMinute")} value={editing?.estimate?.perAudioMinute} />
                            <Button className="hover:bg-primary hover:underline" type="submit">
                                {t("save")}
                            </Button>
                            {editing && (
                                <Button type="button" variant="outline" onClick={() => setEditing(undefined)}>
                                    {t("add")}
                                </Button>
                            )}
                        </form>
                    </CardContent>
                </Card>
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
                                        {[
                                            t(check),
                                            t(m.passed[check] === undefined ? "untested" : m.passed[check] ? "passed" : "failed"),
                                        ].join(" · ")}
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
                                    onClick={() => {
                                        setEditing(m);
                                        document.getElementById("id")?.focus();
                                    }}>
                                    {t("edit")}
                                </Button>
                                <Button variant="outline" onClick={() => setConfirm({ op: "remove", id: m.id })}>
                                    {t("remove")}
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                ))}
                <Card>
                    <CardHeader>
                        <CardTitle>{t("routing")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <form
                            key={state.updatedAt}
                            method="post"
                            className="space-y-4"
                            onSubmit={(event) => {
                                event.preventDefault();
                                submit(configure(new FormData(event.currentTarget)));
                            }}>
                            {(["enabled", "localOnly"] as const).map((key) => (
                                <label key={key} className="flex items-center gap-2">
                                    <input type="checkbox" name={key} defaultChecked={state[key]} />
                                    {t(key)}
                                </label>
                            ))}
                            <Entry name="primary" label={t("primary")} value={state.primary} />
                            <details>
                                <summary className="cursor-pointer">{t("routing")}</summary>
                                <p className="my-3">{t("help")}</p>
                                {purposes.map((p) => (
                                    <div key={p} className="mb-4 grid gap-3 sm:grid-cols-2">
                                        <Entry name={p} label={t(p)} value={state.routes[p]?.override} />
                                        <Entry
                                            name={p + "fallbacks"}
                                            label={[t(p), t("fallbacks")].join(" · ")}
                                            value={state.routes[p]?.fallbacks.join(", ")}
                                        />
                                    </div>
                                ))}
                            </details>
                            {(["hosted", "custom"] as const).map((group) => (
                                <fieldset className="grid gap-3 sm:grid-cols-2" key={group}>
                                    <legend className="mb-2 font-medium">{t(group)}</legend>
                                    {(["concurrency", "seconds"] as const).map((key) => (
                                        <Entry
                                            key={key}
                                            type="number"
                                            required
                                            name={group + key}
                                            label={t(key)}
                                            value={state[group][key]}
                                        />
                                    ))}
                                </fieldset>
                            ))}
                            <Button className="hover:bg-primary hover:underline" type="submit">
                                {t("apply")}
                            </Button>
                        </form>
                    </CardContent>
                </Card>
            </fieldset>
            <KnowledgeIndexCard
                status={index}
                busy={busy}
                onReindex={(id) => confirmed({ op: "reindex", id, acceptCost: true })}
                onCancel={() => index.serving && submit({ op: "reindex", id: index.serving, acceptCost: true })}
            />
            <KnowledgeQuotaForm
                key={"quota" + state.updatedAt}
                values={state.knowledgeQuota}
                busy={busy}
                onSave={(knowledgeQuota) => submit({ op: "configure", knowledgeQuota })}
            />
            <SafeguardsForm
                key={"safeguards" + state.updatedAt}
                values={state.safeguards}
                busy={busy}
                onSave={(safeguards) => submit({ op: "configure", safeguards })}
            />
            <RetentionForm
                key={"retention" + state.updatedAt}
                values={state.retention}
                busy={busy}
                onSave={(retention) => submit({ op: "configure", retention })}
            />
            <BudgetForm
                key={"budget" + state.updatedAt}
                values={state.usage.limits}
                usage={state.usage}
                busy={busy}
                onSave={(usage) => submit({ op: "configure", usage })}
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
                    onConfirm={() => confirmed(confirm)}
                />
            )}
        </div>
    );
}
