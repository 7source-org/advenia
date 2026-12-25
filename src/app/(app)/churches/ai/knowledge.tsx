"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { type RefObject, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { z } from "zod";
import type { KnowledgeIndexStatus, KnowledgeQuota } from "@/features/assistant/schemas";
import { ActionFailure } from "@/components/action-failure";
import type { SettingsCard } from "@/components/assistant/settings-card";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SettingField } from "@/components/setting-field";
import { FieldDescription } from "@/components/ui/field";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { usePageForm } from "@/hooks/use-page-form";
import { focusableTitle } from "@/lib/focus-section-title";
import { failureOf } from "@/lib/form-refusal";
import { numberAsTyped, optionalNumberText } from "@/lib/number-text";

const quotaKeys = ["documents", "totalMegabytes", "fileMegabytes", "embeddingTokens"] as const;
const limits = {
    documents: { min: 1, max: 100000, whole: true },
    totalMegabytes: { min: 0.1, max: 1000000 },
    fileMegabytes: { min: 0.1, max: 10 },
    embeddingTokens: { min: 1, max: 100000000000, whole: true },
};

type Entered = Record<(typeof quotaKeys)[number], string>;

const enteredFrom = (quota: KnowledgeQuota, format: ReturnType<typeof useFormatter>) =>
    Object.fromEntries(quotaKeys.map((key) => [key, numberAsTyped(quota[key], format)])) as Entered;

const quotaSchema = (validation: ReturnType<typeof useTranslations<"Validation">>) => {
    const { documents, totalMegabytes, fileMegabytes, embeddingTokens } = limits;
    return z.object({
        documents: optionalNumberText(validation, documents),
        totalMegabytes: optionalNumberText(validation, totalMegabytes),
        fileMegabytes: optionalNumberText(validation, fileMegabytes),
        embeddingTokens: optionalNumberText(validation, embeddingTokens),
    });
};

/** The knowledge every Church may keep: sources, document megabytes and monthly embedding tokens (empty: no limit). */
export function KnowledgeQuotaForm(card: SettingsCard<KnowledgeQuota>) {
    const t = useTranslations("AI");
    const validation = useTranslations("Validation");
    const format = useFormatter();
    const resolver = useMemo(() => zodResolver(quotaSchema(validation)), [validation]);
    const form = useForm({ resolver, defaultValues: enteredFrom(card.values, format) });
    const page = usePageForm(form, { ...card, values: enteredFrom(card.values, format) }, { focus: "documents" });

    async function submit(quota: KnowledgeQuota) {
        await page.save(
            (version) => card.onSave(quota, version),
            ({ values, version }) => ({ values: enteredFrom(values, format), version }),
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
                <form method="post" noValidate className="grid items-start gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit(submit)}>
                    {quotaKeys.map((key) => (
                        <SettingField
                            key={key}
                            name={key}
                            control={form.control}
                            kind={"whole" in limits[key] ? "whole" : "decimal"}
                            label={t(`quotas.${key}`)}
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

/** It goes away when the rebuild ends, which may be while the person is on it: the card's title takes the focus. */
function StopRebuild({ busy, onStop, title }: { busy: boolean; onStop: () => void; title: RefObject<HTMLElement | null> }) {
    const t = useTranslations("AI");
    const button = useRef<HTMLButtonElement>(null);
    useFocusWhenGone(button, () => focusableTitle(title.current));
    return (
        <PendingButton ref={button} variant="outline" pending={busy} onClick={onStop}>
            {t("indexCancel")}
        </PendingButton>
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
    const title = useRef<HTMLDivElement>(null);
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
                <CardTitle ref={title} role="heading" aria-level={2}>
                    {t("knowledgeIndex")}
                </CardTitle>
                <CardDescription>{t("knowledgeIndexHelp")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {/* Always there, so that the end of a rebuild is told; its progress would be told every few seconds */}
                <div role="status" className="space-y-3">
                    <p>{serving ? t("indexServing", { model: serving }) : t("indexNone")}</p>
                    {building && <p className="font-medium">{t("indexBuilding", { model: building })}</p>}
                    {stopped && !building && <p className="text-destructive">{t("indexStopped", { model: stopped })}</p>}
                </div>
                {building ? (
                    <div className="space-y-2">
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
                        <StopRebuild busy={busy} onStop={onCancel} title={title} />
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
