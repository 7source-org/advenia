"use client";

import { type ReactNode, useId, useState, useTransition } from "react";
import { SparklesIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type AutoFillPreview, type AutoFillResult, type ScheduleKey, autoFillPreviewSchema } from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import type { ActionResult } from "@/lib/action";
import { formatServiceHours } from "../services/format-service-hours";
import { applyMonthAutoFillAction, applySingleAutoFillAction, previewMonthAutoFillAction, previewSingleAutoFillAction } from "./actions";

const ALL_MINISTRIES_VALUE = "__all__";
const localDateOf = (value: string) => new Date(`${value}T00:00:00Z`);

function AutoFillPreviewBody({
    preview,
    pending,
    loadError,
    staleNotice,
    showGroupHeaders,
    onRetry,
}: {
    preview: AutoFillPreview | null;
    pending: boolean;
    loadError: boolean;
    staleNotice: boolean;
    showGroupHeaders: boolean;
    onRetry: () => void;
}) {
    const t = useTranslations("Schedules");
    const services = useTranslations("Services");
    const common = useTranslations("Common");
    const format = useFormatter();
    const proposedId = useId();
    const unfilledId = useId();
    const skippedId = useId();

    return (
        <>
            {staleNotice && (
                <p role="alert" className="rounded-lg bg-secondary p-3 text-sm text-secondary-foreground">
                    {t("autoFill.staleNotice")}
                </p>
            )}
            <div className="max-h-96 space-y-4 overflow-y-auto" aria-busy={pending}>
                {preview ? (
                    <>
                        <section aria-labelledby={proposedId} className="space-y-2">
                            <h3 id={proposedId} className="text-sm font-semibold">
                                {t("autoFill.proposedSection", { count: preview.proposedCount })}
                            </h3>
                            {preview.proposals.length > 0 ? (
                                <ul className="divide-y rounded-md border">
                                    {preview.proposals.map(({ service, ministry, assignments }) => (
                                        <li key={`${service.id}:${ministry.ministryId}`} className="space-y-2 p-3 text-sm">
                                            {showGroupHeaders && (
                                                <div className="space-y-0.5">
                                                    <p className="font-medium">
                                                        {service.name}
                                                        {" · "}
                                                        {ministry.name}
                                                    </p>
                                                    <p className="text-xs text-muted-foreground">
                                                        {format.dateTime(localDateOf(service.localDate), {
                                                            dateStyle: "medium",
                                                            timeZone: "UTC",
                                                        })}
                                                        {" · "}
                                                        {formatServiceHours(format, services, service)}
                                                    </p>
                                                </div>
                                            )}
                                            <ul className="space-y-1.5">
                                                {assignments.map((item) => (
                                                    <li
                                                        key={`${item.positionId}:${item.personId}`}
                                                        className="flex flex-wrap items-center justify-between gap-2">
                                                        <span>
                                                            <span className="font-medium">
                                                                {item.positionName ?? t("implicitPosition")}
                                                            </span>
                                                            {" — "}
                                                            {item.personName}
                                                        </span>
                                                        {(item.awaitingConsent || item.sameDayWarning) && (
                                                            <span className="flex flex-wrap items-center gap-1">
                                                                {item.awaitingConsent && (
                                                                    <Badge variant="outline">{t("awaitingConsent")}</Badge>
                                                                )}
                                                                {item.sameDayWarning && (
                                                                    <Badge variant="secondary">{t("autoFill.sameDayWarning")}</Badge>
                                                                )}
                                                            </span>
                                                        )}
                                                    </li>
                                                ))}
                                            </ul>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="text-sm text-muted-foreground">{t("autoFill.noProposals")}</p>
                            )}
                        </section>

                        {preview.unfilled.length > 0 && (
                            <section aria-labelledby={unfilledId} className="space-y-2">
                                <h3 id={unfilledId} className="text-sm font-semibold">
                                    {t("autoFill.unfilledSection", { count: preview.unfilledCount })}
                                </h3>
                                <ul className="divide-y rounded-md border">
                                    {preview.unfilled.map((item) => (
                                        <li
                                            key={`${item.serviceId}:${item.ministryId}:${item.positionId}:${item.reason}`}
                                            className="space-y-0.5 p-3 text-sm">
                                            {showGroupHeaders && (
                                                <p className="text-xs text-muted-foreground">
                                                    {item.service.name}
                                                    {" · "}
                                                    {format.dateTime(localDateOf(item.service.localDate), {
                                                        dateStyle: "medium",
                                                        timeZone: "UTC",
                                                    })}
                                                    {" · "}
                                                    {item.ministryName}
                                                </p>
                                            )}
                                            <p className="font-medium">
                                                {t("autoFill.unfilledItem", {
                                                    position: item.positionName ?? t("implicitPosition"),
                                                    count: item.count,
                                                })}
                                            </p>
                                            <p className="text-muted-foreground">{t(`autoFill.unfilledReasons.${item.reason}`)}</p>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}

                        {preview.skipped.length > 0 && (
                            <section aria-labelledby={skippedId} className="space-y-2">
                                <h3 id={skippedId} className="text-sm font-semibold">
                                    {t("autoFill.skippedSection", { count: preview.skippedCount })}
                                </h3>
                                <ul className="divide-y rounded-md border">
                                    {preview.skipped.map((item) => (
                                        <li
                                            key={`${item.serviceId}:${item.ministryId}:${item.positionId ?? ""}:${item.reason}`}
                                            className="space-y-0.5 p-3 text-sm">
                                            {showGroupHeaders && (
                                                <p className="font-medium">
                                                    {item.service.name}
                                                    {" · "}
                                                    {item.ministryName}
                                                </p>
                                            )}
                                            {showGroupHeaders && (
                                                <p className="text-xs text-muted-foreground">
                                                    {format.dateTime(localDateOf(item.service.localDate), {
                                                        dateStyle: "medium",
                                                        timeZone: "UTC",
                                                    })}
                                                    {" · "}
                                                    {formatServiceHours(format, services, item.service)}
                                                </p>
                                            )}
                                            {item.positionId && <p className="font-medium">{item.positionName ?? t("implicitPosition")}</p>}
                                            <p className="text-muted-foreground">{t(`autoFill.skipReasons.${item.reason}`)}</p>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                    </>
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
    showGroupHeaders,
    initialTarget,
    controls,
    fetchPreview,
    applyPreview,
}: {
    triggerLabel: string;
    title: string;
    description: string;
    showGroupHeaders: boolean;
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
            if (
                result.code === "SCHEDULE_PREVIEW_STALE" &&
                result.details &&
                typeof result.details === "object" &&
                "preview" in result.details
            ) {
                const updated = autoFillPreviewSchema.safeParse(result.details.preview);
                if (updated.success) {
                    setPreview(updated.data);
                    setVariant(updated.data.variant);
                    setStaleNotice(true);
                    return;
                }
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
                    showGroupHeaders={showGroupHeaders}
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
            showGroupHeaders={false}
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
            showGroupHeaders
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
