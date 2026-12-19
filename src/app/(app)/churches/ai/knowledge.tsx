"use client";
import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { KnowledgeIndexStatus, KnowledgeQuota } from "@/features/assistant/schemas";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

const quotaKeys = ["documents", "totalMegabytes", "fileMegabytes", "embeddingTokens"] as const;

/** The knowledge every Church may keep: sources, document megabytes and monthly embedding tokens (empty: no limit). */
export function KnowledgeQuotaForm({
    values,
    busy,
    onSave,
}: {
    values: KnowledgeQuota;
    busy: boolean;
    onSave: (quota: KnowledgeQuota) => void;
}) {
    const t = useTranslations("AI");
    return (
        <Card>
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("knowledgeQuota")}
                </CardTitle>
                <CardDescription>{t("knowledgeQuotaHelp")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form
                    method="post"
                    className="grid gap-4 sm:grid-cols-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        const read = (key: (typeof quotaKeys)[number]) => {
                            const value = String(data.get(key) ?? "")
                                .trim()
                                .replace(",", ".");
                            return value ? Number(value) : null;
                        };
                        onSave(Object.fromEntries(quotaKeys.map((key) => [key, read(key)])) as KnowledgeQuota);
                    }}>
                    {quotaKeys.map((key) => (
                        <Field key={key}>
                            <FieldLabel htmlFor={`quota-${key}`}>{t(`quotas.${key}`)}</FieldLabel>
                            <Input
                                id={`quota-${key}`}
                                name={key}
                                type="number"
                                min={key === "documents" || key === "embeddingTokens" ? 1 : 0.1}
                                step={key === "documents" || key === "embeddingTokens" ? 1 : 0.1}
                                max={key === "fileMegabytes" ? 10 : undefined}
                                defaultValue={values[key] ?? ""}
                                disabled={busy}
                            />
                        </Field>
                    ))}
                    <FieldDescription className="sm:col-span-2">{t("knowledgeQuotaEmpty")}</FieldDescription>
                    <Button type="submit" disabled={busy} className="justify-self-start">
                        {t("saveQuota")}
                    </Button>
                </form>
            </CardContent>
        </Card>
    );
}

/**
 * The Church knowledge index: the model answering, and a switch to the routed one, started only after its estimated
 * re-indexing cost (or an unavailable-cost notice) was confirmed; then its progress until the atomic cutover.
 */
export function KnowledgeIndexCard({
    status,
    busy,
    onReindex,
    onCancel,
}: {
    status: KnowledgeIndexStatus;
    busy: boolean;
    onReindex: (id: string) => void;
    onCancel: () => void;
}) {
    const t = useTranslations("AI");
    const format = useFormatter();
    const [confirm, setConfirm] = useState(false);
    const { serving, routed, building, stopped, progress, estimate } = status;
    const cost =
        estimate && estimate.cost !== null
            ? t("reindexCost", {
                  tokens: format.number(estimate.tokens),
                  cost: format.number(estimate.cost, { style: "currency", currency: estimate.currency }),
              })
            : estimate && t("reindexCostUnavailable", { tokens: format.number(estimate.tokens) });
    return (
        <Card>
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("knowledgeIndex")}
                </CardTitle>
                <CardDescription>{t("knowledgeIndexHelp")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                <p>{serving ? t("indexServing", { model: serving }) : t("indexNone")}</p>
                {stopped && !building && (
                    <p role="status" className="text-destructive">
                        {t("indexStopped", { model: stopped })}
                    </p>
                )}
                {building ? (
                    <div role="status" className="space-y-2">
                        <p className="font-medium">{t("indexBuilding", { model: building })}</p>
                        {progress && (
                            <>
                                <progress
                                    className="w-full"
                                    max={Math.max(progress.total, 1)}
                                    value={progress.done}
                                    aria-label={t("indexProgressLabel")}
                                />
                                <p>{t("indexProgress", { done: progress.done, total: progress.total })}</p>
                            </>
                        )}
                        <Button variant="outline" disabled={busy} onClick={onCancel}>
                            {t("indexCancel")}
                        </Button>
                    </div>
                ) : (
                    routed &&
                    routed !== serving &&
                    estimate && (
                        <div className="space-y-2">
                            <p className="font-medium">{t("indexSwitch", { model: routed })}</p>
                            <p>{cost}</p>
                            <Button disabled={busy} onClick={() => setConfirm(true)}>
                                {t("indexRebuild", { model: routed })}
                            </Button>
                        </div>
                    )
                )}
                {confirm && estimate && (
                    <ConfirmDialog
                        open
                        onOpenChange={(open) => !open && setConfirm(false)}
                        title={t("indexConfirm", { model: estimate.model })}
                        description={`${cost} ${t("indexConfirmHelp")}`}
                        onConfirm={() => {
                            setConfirm(false);
                            onReindex(estimate.model);
                        }}
                    />
                )}
            </CardContent>
        </Card>
    );
}
