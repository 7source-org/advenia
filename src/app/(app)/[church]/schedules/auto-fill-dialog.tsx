"use client";

import { type ComponentType, type ReactNode, useId } from "react";
import { SparklesIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AutoFillPreview, AutoFillResult, ScheduleKey } from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import type { ActionResult } from "@/lib/action";
import { applyMonthAutoFillAction, applySingleAutoFillAction, previewMonthAutoFillAction, previewSingleAutoFillAction } from "./actions";
import { MonthPreview, SchedulePreview } from "./auto-fill-lists";
import { previewOfRefusal } from "./preview-of-refusal";
import { ReviewedPreviewBody } from "./reviewed-preview-body";
import { useReviewedPreview } from "./use-reviewed-preview";

const ALL_MINISTRIES_VALUE = "__all__";
const localDateOf = (value: string) => new Date(`${value}T00:00:00Z`);

type PreviewComponent = ComponentType<{ preview: AutoFillPreview }>;

function AutoFillDialogShell<T>({
    triggerLabel,
    title,
    description,
    Preview,
    initialTarget,
    controls,
    fetchPreview,
    applyPreview,
}: {
    triggerLabel: string;
    title: string;
    description: string;
    Preview: PreviewComponent;
    initialTarget: T;
    controls?: (helpers: { target: T; applying: boolean; selectTarget: (nextTarget: T) => void }) => ReactNode;
    fetchPreview: (target: T, variant: number) => Promise<ActionResult<AutoFillPreview>>;
    applyPreview: (target: T, preview: AutoFillPreview) => Promise<ActionResult<AutoFillResult>>;
}) {
    const t = useTranslations("Schedules");
    const common = useTranslations("Common");

    const reviewed = useReviewedPreview<{ value: T; variant: number }, AutoFillPreview, AutoFillResult>({
        initialTarget: { value: initialTarget, variant: 0 },
        read: ({ value, variant }) => fetchPreview(value, variant),
        apply: ({ value }, data) => applyPreview(value, data),
        stalePreview: (refusal) => previewOfRefusal(refusal, ({ autoFillPreviewSchema }) => autoFillPreviewSchema),
        onApplied: (data) => toast.success(t("autoFill.appliedToast", { count: data.addedCount })),
    });

    const hasProposals = reviewed.canApply && (reviewed.preview?.proposedCount ?? 0) > 0;

    return (
        <Dialog open={reviewed.open} onOpenChange={reviewed.onOpenChange}>
            <DialogTrigger render={<Button variant="outline" />}>
                <SparklesIcon aria-hidden="true" />
                {triggerLabel}
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                {controls?.({
                    target: reviewed.target.value,
                    applying: reviewed.applying,
                    selectTarget: (nextTarget) => reviewed.select({ value: nextTarget, variant: 0 }),
                })}
                <ReviewedPreviewBody
                    state={reviewed.state}
                    announce={(data) => t("autoFill.summary", { count: data.proposedCount })}
                    onRetry={reviewed.retry}
                    staleReplacedText={t("autoFill.staleNotice")}
                    staleReloadText={t("autoFill.staleReload")}
                    replacingLabel={t("autoFill.generating")}>
                    {(data) => <Preview preview={data} />}
                </ReviewedPreviewBody>
                <DialogFooter className="flex-wrap gap-2">
                    <PendingButton
                        type="button"
                        variant="outline"
                        pending={reviewed.replacing}
                        pendingLabel={t("autoFill.generating")}
                        disabled={reviewed.applying || !hasProposals}
                        onClick={() => {
                            if (reviewed.preview) {
                                reviewed.replace({ value: reviewed.target.value, variant: reviewed.preview.variant + 1 });
                            }
                        }}>
                        {t("autoFill.generateAnother")}
                    </PendingButton>
                    <Button type="button" variant="outline" disabled={reviewed.applying} onClick={() => reviewed.onOpenChange(false)}>
                        {common("cancel")}
                    </Button>
                    <PendingButton
                        type="button"
                        pending={reviewed.applying}
                        pendingLabel={t("autoFill.applying")}
                        disabled={!hasProposals}
                        onClick={reviewed.confirm}>
                        {t("autoFill.applyToDrafts")}
                    </PendingButton>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

export function SingleAutoFillDialog({
    churchId,
    scheduleKey,
    ministryName,
}: {
    churchId: string;
    scheduleKey: ScheduleKey;
    ministryName: string;
}) {
    const t = useTranslations("Schedules");
    const call = useServerAction();
    return (
        <AutoFillDialogShell
            triggerLabel={t("autoFill.button")}
            title={t("autoFill.singleTitle", { ministry: ministryName })}
            description={t("autoFill.singleDescription")}
            Preview={SchedulePreview}
            initialTarget={null}
            fetchPreview={(_, variant) => call(previewSingleAutoFillAction, churchId, scheduleKey, variant)}
            applyPreview={(_, preview) =>
                call(applySingleAutoFillAction, churchId, scheduleKey, {
                    variant: preview.variant,
                    fingerprint: preview.fingerprint,
                })
            }
        />
    );
}

type ManageableMinistry = { ministryId: string; name: string };

export function MonthAutoFillDialog({
    churchId,
    month,
    ministries,
    selectedMinistryId,
}: {
    churchId: string;
    month: string;
    ministries: readonly ManageableMinistry[];
    selectedMinistryId?: string;
}) {
    const t = useTranslations("Schedules");
    const call = useServerAction();
    const format = useFormatter();
    const selectId = useId();

    const singleMinistryId = ministries.length === 1 ? ministries[0]!.ministryId : undefined;
    const defaultTarget =
        singleMinistryId ??
        (selectedMinistryId && ministries.some(({ ministryId }) => ministryId === selectedMinistryId)
            ? selectedMinistryId
            : ALL_MINISTRIES_VALUE);

    const ministryIdOf = (value: string) => (value === ALL_MINISTRIES_VALUE ? undefined : value);
    const monthLabel = format.dateTime(localDateOf(`${month}-01`), { month: "long", year: "numeric", timeZone: "UTC" });
    const choices = [
        { value: ALL_MINISTRIES_VALUE, label: t("allMinistries") },
        ...ministries.map(({ ministryId, name }) => ({ value: ministryId, label: name })),
    ];

    return (
        <AutoFillDialogShell
            triggerLabel={t("autoFill.monthButton")}
            title={t("autoFill.monthTitle", { month: monthLabel })}
            description={t("autoFill.monthDescription")}
            Preview={MonthPreview}
            initialTarget={defaultTarget}
            fetchPreview={(target, variant) => call(previewMonthAutoFillAction, churchId, month, ministryIdOf(target), variant)}
            applyPreview={(target, preview) =>
                call(applyMonthAutoFillAction, churchId, {
                    month,
                    ...(ministryIdOf(target) && { ministryId: ministryIdOf(target) }),
                    variant: preview.variant,
                    fingerprint: preview.fingerprint,
                })
            }
            controls={({ target, applying, selectTarget }) =>
                ministries.length > 1 ? (
                    <Field>
                        <FieldLabel htmlFor={selectId}>{t("ministry")}</FieldLabel>
                        <Select
                            items={Object.fromEntries(choices.map(({ value, label }) => [value, label]))}
                            value={target}
                            disabled={applying}
                            onValueChange={(value) => {
                                if (typeof value === "string" && value !== target) {
                                    selectTarget(value);
                                }
                            }}>
                            <SelectTrigger id={selectId} className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {choices.map(({ value, label }) => (
                                    <SelectItem key={value} value={value}>
                                        {label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                ) : null
            }
        />
    );
}
