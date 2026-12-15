"use client";

import { useId, useState, useTransition } from "react";
import { SparklesIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type AutoFillPreview, type ScheduleKey, autoFillPreviewSchema } from "@/features/schedules/schemas";
import { formatServiceHours } from "../services/format-service-hours";
import { applyMonthAutoFillAction, applySingleAutoFillAction, previewMonthAutoFillAction, previewSingleAutoFillAction } from "./actions";

const ALL_MINISTRIES_VALUE = "__all__";
const localDateOf = (value: string) => new Date(`${value}T00:00:00Z`);

export function AutoFillPreviewBody({
    preview,
    pending,
    staleNotice,
    showGroupHeaders,
}: {
    preview: AutoFillPreview | null;
    pending: boolean;
    staleNotice: boolean;
    showGroupHeaders: boolean;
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
                ) : (
                    <p className="text-sm text-muted-foreground">{common("pleaseWait")}</p>
                )}
            </div>
        </>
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
    const common = useTranslations("Common");

    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const [variant, setVariant] = useState(0);
    const [preview, setPreview] = useState<AutoFillPreview | null>(null);
    const [staleNotice, setStaleNotice] = useState(false);

    function loadPreview(nextVariant: number) {
        setVariant(nextVariant);
        setStaleNotice(false);
        startTransition(async () => {
            const result = await previewSingleAutoFillAction(churchId, scheduleKey, nextVariant);
            if (result.ok) setPreview(result.data);
            else toast.error(result.error);
        });
    }

    function confirmApply() {
        if (!preview || preview.proposedCount === 0) return;
        startTransition(async () => {
            const result = await applySingleAutoFillAction(churchId, scheduleKey, {
                variant: preview.variant,
                fingerprint: preview.fingerprint,
            });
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
            toast.error(result.error);
        });
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (pending) return;
                setOpen(next);
                if (next) {
                    setPreview(null);
                    loadPreview(0);
                }
            }}>
            <DialogTrigger render={<Button variant="outline" />}>
                <SparklesIcon aria-hidden="true" />
                {t("autoFill.button")}
            </DialogTrigger>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("autoFill.singleTitle", { ministry: ministryName })}</DialogTitle>
                    <DialogDescription>{t("autoFill.singleDescription")}</DialogDescription>
                </DialogHeader>
                <AutoFillPreviewBody preview={preview} pending={pending} staleNotice={staleNotice} showGroupHeaders={false} />
                <DialogFooter className="flex-wrap gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={pending || !preview || preview.proposedCount === 0}
                        onClick={() => loadPreview(variant + 1)}>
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
    const common = useTranslations("Common");
    const format = useFormatter();
    const selectId = useId();

    const singleMinistryId = ministries.length === 1 ? ministries[0]!.ministryId : undefined;
    const defaultTarget =
        singleMinistryId ??
        (selectedMinistryId && ministries.some(({ ministryId }) => ministryId === selectedMinistryId)
            ? selectedMinistryId
            : ALL_MINISTRIES_VALUE);

    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const [target, setTarget] = useState(defaultTarget);
    const [variant, setVariant] = useState(0);
    const [preview, setPreview] = useState<AutoFillPreview | null>(null);
    const [staleNotice, setStaleNotice] = useState(false);

    const ministryIdOf = (value: string) => (value === ALL_MINISTRIES_VALUE ? undefined : value);

    function loadPreview(nextTarget: string, nextVariant: number) {
        setTarget(nextTarget);
        setVariant(nextVariant);
        setStaleNotice(false);
        startTransition(async () => {
            const result = await previewMonthAutoFillAction(churchId, month, ministryIdOf(nextTarget), nextVariant);
            if (result.ok) setPreview(result.data);
            else toast.error(result.error);
        });
    }

    function confirmApply() {
        if (!preview || preview.proposedCount === 0) return;
        startTransition(async () => {
            const result = await applyMonthAutoFillAction(churchId, {
                month,
                ...(ministryIdOf(target) && { ministryId: ministryIdOf(target) }),
                variant: preview.variant,
                fingerprint: preview.fingerprint,
            });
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
            toast.error(result.error);
        });
    }

    const monthLabel = format.dateTime(localDateOf(`${month}-01`), { month: "long", year: "numeric", timeZone: "UTC" });
    const choices = [
        { value: ALL_MINISTRIES_VALUE, label: t("allMinistries") },
        ...ministries.map(({ ministryId, name }) => ({ value: ministryId, label: name })),
    ];

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (pending) return;
                setOpen(next);
                if (next) {
                    setPreview(null);
                    loadPreview(defaultTarget, 0);
                }
            }}>
            <DialogTrigger render={<Button variant="outline" />}>
                <SparklesIcon aria-hidden="true" />
                {t("autoFill.monthButton")}
            </DialogTrigger>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("autoFill.monthTitle", { month: monthLabel })}</DialogTitle>
                    <DialogDescription>{t("autoFill.monthDescription")}</DialogDescription>
                </DialogHeader>
                {ministries.length > 1 && (
                    <Field>
                        <FieldLabel htmlFor={selectId}>{t("ministry")}</FieldLabel>
                        <Select
                            items={Object.fromEntries(choices.map(({ value, label }) => [value, label]))}
                            value={target}
                            disabled={pending}
                            onValueChange={(value) => {
                                if (typeof value === "string" && value !== target) {
                                    setPreview(null);
                                    loadPreview(value, 0);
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
                )}
                <AutoFillPreviewBody preview={preview} pending={pending} staleNotice={staleNotice} showGroupHeaders />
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
