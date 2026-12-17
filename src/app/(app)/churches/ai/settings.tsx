"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { z } from "zod";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { aiSchema, changeSchema, checks, purposes, type Change } from "@/features/assistant/schemas";
type Settings = z.infer<typeof aiSchema>;
type Profile = Settings["models"][number];
const providers = { openai: "OpenAI", google: "Google", anthropic: "Anthropic", compatible: "OpenAI-compatible", ollama: "Ollama" };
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
export function AISettings({ initial }: { initial: Settings }) {
    const t = useTranslations("AI");
    const errors = useTranslations("Errors");
    const [state, setState] = useState(initial);
    const [editing, setEditing] = useState<Profile>();
    const [confirm, setConfirm] = useState<Extract<Change, { op: "remove" | "probe" }>>();
    const [busy, start] = useTransition();
    function submit(value: unknown) {
        const change = changeSchema.safeParse(value);
        if (!change.success) {
            toast.error(errors("invalidData"));
            return;
        }
        start(async () => {
            try {
                // Keep credentials out of development Server Action logs.
                const response = await fetch("/api/v1/instance/ai", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json", "If-Match": '"' + Date.parse(state.updatedAt) + '"' },
                    body: JSON.stringify(change.data),
                });
                const body = await response.json();
                if (!response.ok) {
                    const code = ("codes." + body.error.code) as Parameters<typeof errors.has>[0];
                    toast.error(errors.has(code) ? errors(code) : errors("invalidData"));
                    return;
                }
                setState(aiSchema.parse(body));
                setEditing(undefined);
                toast.success(t("saved"));
            } catch {
                toast.error(errors("internal"));
            }
        });
    }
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
                                    .map((pair) => pair.join(" "))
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
            {confirm && (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setConfirm(undefined);
                    }}
                    title={[t(confirm.op === "remove" ? "remove" : confirm.check), confirm.id].join(" · ")}
                    description={confirm.op === "probe" ? t("warning") : undefined}
                    destructive={confirm.op === "remove"}
                    onConfirm={() => submit(confirm)}
                />
            )}
        </div>
    );
}
