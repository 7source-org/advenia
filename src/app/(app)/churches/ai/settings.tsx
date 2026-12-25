"use client";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BudgetForm } from "@/components/assistant/budget-form";
import { RetentionForm } from "@/components/assistant/retention-form";
import { SafeguardsForm } from "@/components/assistant/safeguards-form";
import { INSTANCE_AI, keptBy } from "@/components/assistant/settings-card";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAssistantSave } from "@/components/use-assistant-save";
import { aiSchema, type Change, checks, type KnowledgeIndexStatus } from "@/features/assistant/schemas";
import { usePrivateRead } from "@/hooks/use-private-read";
import { KnowledgeIndexCard, KnowledgeQuotaForm } from "./knowledge";
import { ModelForm, type ModelFormHandle, type Send, type Settings } from "./model-form";
import { RoutingForm } from "./routing-form";

const url = "/api/v1/instance/ai";
const indexUrl = `${url}/knowledge-index`;
/** Between two reads of a rebuild's progress */
const rebuildPoll = 4000;

const newest = (one: Settings, other: Settings) => (other.updatedAt > one.updatedAt ? other : one);

export function AISettings({ initial, index: initialIndex }: { initial: Settings; index: KnowledgeIndexStatus }) {
    const t = useTranslations("AI");
    const [state, setState] = useState(initial);
    const [rebuilding, setRebuilding] = useState(!!initialIndex.building);
    const read = usePrivateRead<KnowledgeIndexStatus>("instance", indexUrl, { every: rebuilding ? rebuildPoll : 0 });
    // What was read is of this visit only: the next one starts from its page
    const { forget } = read;
    useEffect(() => forget, [forget]);
    const index = read.denied ? undefined : (read.data ?? initialIndex);
    if (rebuilding !== !!index?.building) setRebuilding(!!index?.building);
    /** The model on the form, a new one without an id; each opening is a form of its own */
    const [open, setOpen] = useState<{ id?: string; opening: number }>({ opening: 0 });
    const modelForm = useRef<ModelFormHandle>(null);
    const [confirm, setConfirm] = useState<Extract<Change, { op: "remove" | "probe" }>>();
    const { busy, save, send } = useAssistantSave();
    const format = useFormatter();
    // The page was read again, after someone else's change
    if (initial.updatedAt > state.updatedAt) setState(initial);
    const edit = (id?: string) => setOpen(({ opening }) => ({ id, opening: opening + 1 }));

    function saved(body: unknown) {
        const next = aiSchema.parse(body);
        setState((current) => newest(current, next));
        // A change of models, routes or local-only mode can change which index answers or what a switch costs.
        void read.refresh();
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
                                        queueMicrotask(() => modelForm.current?.focus());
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
                models={state.models.map(({ id }) => id)}
                values={state}
                onSave={async (change, version) => keptBy(await sendOver(change, version), (saved) => saved)}
            />
            {index && (
                <KnowledgeIndexCard
                    status={index}
                    busy={busy}
                    onReindex={(id) => confirmed({ op: "reindex", id, acceptCost: true })}
                    onCancel={() =>
                        index.serving && save(url, state.updatedAt, { op: "reindex", id: index.serving, acceptCost: true }, saved)
                    }
                />
            )}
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
