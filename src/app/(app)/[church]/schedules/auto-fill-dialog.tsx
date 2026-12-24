"use client";

import { type ComponentType, type ReactNode, useId, useState, useTransition } from "react";
import { SparklesIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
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

const ALL_MINISTRIES_VALUE = "__all__";
const localDateOf = (value: string) => new Date(`${value}T00:00:00Z`);

type PreviewComponent = ComponentType<{ preview: AutoFillPreview }>;

function AutoFillPreviewBody({
    preview,
    pending,
    loadError,
    staleNotice,
    Preview,
    onRetry,
}: {
    preview: AutoFillPreview | null;
    pending: boolean;
    loadError: boolean;
    staleNotice: boolean;
    Preview: PreviewComponent;
    onRetry: () => void;
}) {
    const t = useTranslations("Schedules");
    const common = useTranslations("Common");

    return (
        <>
            {staleNotice && (
                <p role="alert" className="rounded-lg bg-secondary p-3 text-sm text-secondary-foreground">
                    {t("autoFill.staleNotice")}
                </p>
            )}
            <div className="max-h-96 space-y-4 overflow-y-auto" aria-busy={pending}>
                {preview ? (
                    <Preview preview={preview} />
                ) : loadError && !pending ? (
                    <div role="alert" className="space-y-2 rounded-lg bg-secondary p-3 text-sm text-secondary-foreground">
                        <p>{t("autoFill.loadError")}</p>
                        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                            {t("autoFill.retry")}
                        </Button>
                    </div>
                ) : (
                    <p className="text-sm text-muted-foreground">{common("pleaseWait")}</p>
                )}
            </div>
        </>
    );
}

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
    controls?: (helpers: { target: T; pending: boolean; selectTarget: (nextTarget: T) => void }) => ReactNode;
    fetchPreview: (target: T, variant: number) => Promise<ActionResult<AutoFillPreview>>;
    applyPreview: (target: T, preview: AutoFillPreview) => Promise<ActionResult<AutoFillResult>>;
}) {
    const t = useTranslations("Schedules");
    const common = useTranslations("Common");

    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const [target, setTarget] = useState<T>(initialTarget);
    const [variant, setVariant] = useState(0);
    const [preview, setPreview] = useState<AutoFillPreview | null>(null);
    const [loadError, setLoadError] = useState(false);
    const [staleNotice, setStaleNotice] = useState(false);

    function loadPreview(nextTarget: T, nextVariant: number, clearExisting = false) {
        setTarget(nextTarget);
        setVariant(nextVariant);
        setStaleNotice(false);
        setLoadError(false);
        if (clearExisting) setPreview(null);
        startTransition(async () => {
            const result = await fetchPreview(nextTarget, nextVariant);
            if (result.ok) {
                setPreview(result.data);
            } else {
                setLoadError(true);
                toastFailure(result);
            }
        });
    }

    function confirmApply() {
        if (!preview || preview.proposedCount === 0) return;
        startTransition(async () => {
            const result = await applyPreview(target, preview);
            if (result.ok) {
                setOpen(false);
                toast.success(t("autoFill.appliedToast", { count: result.data.addedCount }));
                return;
            }
            const updated = await previewOfRefusal(result, ({ autoFillPreviewSchema }) => autoFillPreviewSchema);
            if (updated) {
                setPreview(updated);
                setVariant(updated.variant);
                setStaleNotice(true);
                return;
            }
            toastFailure(result);
        });
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (pending) return;
                setOpen(next);
                if (next) {
                    loadPreview(initialTarget, 0, true);
                }
            }}>
            <DialogTrigger render={<Button variant="outline" />}>
                <SparklesIcon aria-hidden="true" />
                {triggerLabel}
            </DialogTrigger>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                {controls?.({
                    target,
                    pending,
                    selectTarget: (nextTarget) => loadPreview(nextTarget, 0, true),
                })}
                <AutoFillPreviewBody
                    preview={preview}
                    pending={pending}
                    loadError={loadError}
                    staleNotice={staleNotice}
                    Preview={Preview}
                    onRetry={() => loadPreview(target, variant, true)}
                />
                <DialogFooter className="flex-wrap gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={pending || !preview || preview.proposedCount === 0}
                        onClick={() => loadPreview(target, variant + 1)}>
                        {t("autoFill.generateAnother")}
                    </Button>
                    <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
                        {common("cancel")}
                    </Button>
                    <Button type="button" disabled={pending || !preview || preview.proposedCount === 0} onClick={confirmApply}>
                        {t("autoFill.applyToDrafts")}
                    </Button>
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
            controls={({ target, pending, selectTarget }) =>
                ministries.length > 1 ? (
                    <Field>
                        <FieldLabel htmlFor={selectId}>{t("ministry")}</FieldLabel>
                        <Select
                            items={Object.fromEntries(choices.map(({ value, label }) => [value, label]))}
                            value={target}
                            disabled={pending}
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
