"use client";
import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import type { KnowledgeIndexStatus, KnowledgeQuota } from "@/features/assistant/schemas";
import { ActionFailure } from "@/components/action-failure";
import type { SettingsCard } from "@/components/assistant/settings-card";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { usePageForm } from "@/hooks/use-page-form";
import { failureOf } from "@/lib/form-refusal";

const quotaKeys = ["documents", "totalMegabytes", "fileMegabytes", "embeddingTokens"] as const;

type Entered = Record<(typeof quotaKeys)[number], string>;

const enteredFrom = (quota: KnowledgeQuota) => Object.fromEntries(quotaKeys.map((key) => [key, quota[key]?.toString() ?? ""])) as Entered;

/** The knowledge every Church may keep: sources, document megabytes and monthly embedding tokens (empty: no limit). */
export function KnowledgeQuotaForm(card: SettingsCard<KnowledgeQuota>) {
    const t = useTranslations("AI");
    const form = useForm<Entered>({ defaultValues: enteredFrom(card.values) });
    const page = usePageForm(form, { ...card, values: enteredFrom(card.values) }, { focus: "documents" });

    async function submit(entered: Entered) {
        const read = (key: keyof Entered) => {
            const value = entered[key].trim().replace(",", ".");
            return value ? Number(value) : null;
        };
        const quota = Object.fromEntries(quotaKeys.map((key) => [key, read(key)])) as KnowledgeQuota;
        await page.save(
            (version) => card.onSave(quota, version),
            ({ values, version }) => ({ values: enteredFrom(values), version }),
        );
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("knowledgeQuota")}
                </CardTitle>
                <CardDescription>{t("knowledgeQuotaHelp")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form method="post" className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit(submit)}>
                    {quotaKeys.map((key) => (
                        <Controller
                            key={key}
                            name={key}
                            control={form.control}
                            render={({ field }) => (
                                <Field>
                                    <FieldLabel htmlFor={`quota-${key}`}>{t(`quotas.${key}`)}</FieldLabel>
                                    <Input
                                        {...field}
                                        id={`quota-${key}`}
                                        type="number"
                                        min={key === "documents" || key === "embeddingTokens" ? 1 : 0.1}
                                        step={key === "documents" || key === "embeddingTokens" ? 1 : 0.1}
                                        max={key === "fileMegabytes" ? 10 : undefined}
                                    />
                                </Field>
                            )}
                        />
                    ))}
                    <FieldDescription className="sm:col-span-2">{t("knowledgeQuotaEmpty")}</FieldDescription>
                    <div className="space-y-4 sm:col-span-2">
                        <ActionFailure failure={failureOf(form)} current={page.current} />
                        <PendingButton type="submit" pending={form.formState.isSubmitting}>
                            {t("saveQuota")}
                        </PendingButton>
                    </div>
                </form>
                {page.question}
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
    onReindex: (id: string) => Promise<ConfirmResult>;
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
                        onConfirm={() => onReindex(estimate.model)}
                    />
                )}
            </CardContent>
        </Card>
    );
}
