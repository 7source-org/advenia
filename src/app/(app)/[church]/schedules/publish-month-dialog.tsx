"use client";

import { useId } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MonthPublishPreview } from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { formatServiceHours } from "../services/format-service-hours";
import { previewMonthlyPublicationAction, publishMonthSchedulesAction } from "./actions";
import { ScheduleConflictList } from "./conflict-list";
import { previewOfRefusal } from "./preview-of-refusal";
import { ReviewedPreviewBody } from "./reviewed-preview-body";
import { useReviewedPreview } from "./use-reviewed-preview";

type ManageableMinistry = { ministryId: string; name: string };

const localDateOf = (value: string) => new Date(`${value}T00:00:00Z`);

export function PublishMonthDialog({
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
    const services = useTranslations("Services");
    const common = useTranslations("Common");
    const call = useServerAction();
    const format = useFormatter();
    const selectId = useId();
    const ministryHeadingId = useId();
    const readyHeadingId = useId();
    const blockedHeadingId = useId();

    const defaultMinistryId =
        ministries.find(({ ministryId }) => ministryId === selectedMinistryId)?.ministryId ?? ministries[0]?.ministryId ?? "";

    const reviewed = useReviewedPreview<string, MonthPublishPreview, { published: unknown[] }>({
        initialTarget: defaultMinistryId,
        read: (targetMinistryId) => call(previewMonthlyPublicationAction, churchId, month, targetMinistryId),
        apply: (_, preview) =>
            call(publishMonthSchedulesAction, churchId, {
                month: preview.month,
                ministryId: preview.ministry.ministryId,
                selection: preview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
            }),
        stalePreview: (refusal) => previewOfRefusal(refusal, ({ monthPublishPreviewSchema }) => monthPublishPreviewSchema),
        onApplied: (data) => toast.success(t("monthPublishedToast", { count: data.published.length })),
    });

    const monthLabel = format.dateTime(localDateOf(`${month}-01`), { month: "long", year: "numeric", timeZone: "UTC" });
    const readyCount = reviewed.preview?.ready.length ?? 0;
    const ministryItems = ministries.map(({ ministryId: value, name: label }) => ({ value, label }));

    return (
        <Dialog open={reviewed.open} onOpenChange={reviewed.onOpenChange}>
            <DialogTrigger render={<Button variant="default" />}>{t("publishMonth")}</DialogTrigger>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("publishMonthTitle", { month: monthLabel })}</DialogTitle>
                    <DialogDescription>{t("publishMonthDescription")}</DialogDescription>
                </DialogHeader>
                {ministries.length > 1 && (
                    <Field>
                        <FieldLabel htmlFor={selectId}>{t("ministry")}</FieldLabel>
                        <Select
                            items={ministryItems}
                            value={reviewed.target}
                            disabled={reviewed.applying}
                            onValueChange={(value) => {
                                if (value) reviewed.select(value);
                            }}>
                            <SelectTrigger id={selectId} className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {ministryItems.map(({ value, label }) => (
                                    <SelectItem key={value} value={value}>
                                        {label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                )}
                <ReviewedPreviewBody
                    state={reviewed.state}
                    announce={(data) => t("publishMonthSummary", { count: data.ready.length })}
                    onRetry={reviewed.retry}
                    staleReplacedText={t("previewStaleNotice")}
                    staleReloadText={t("previewStaleReload")}>
                    {(preview) => (
                        <section aria-labelledby={ministryHeadingId} className="space-y-4">
                            <h3 id={ministryHeadingId} className="font-semibold">
                                {preview.ministry.name}
                            </h3>
                            <section aria-labelledby={readyHeadingId} className="space-y-2">
                                <h4 id={readyHeadingId} className="text-base font-semibold">
                                    {t("readyToPublish", { count: preview.ready.length })}
                                </h4>
                                {preview.ready.length > 0 ? (
                                    <ul className="divide-y rounded-md border">
                                        {preview.ready.map(
                                            ({
                                                scheduleId,
                                                service,
                                                assignmentCount,
                                                vacancies,
                                                excess,
                                                confirmationDeadline,
                                                conflicts,
                                            }) => (
                                                <li key={scheduleId} className="space-y-0.5 p-3 text-base">
                                                    <p className="font-medium">{service.name}</p>
                                                    <p className="text-muted-foreground">
                                                        {format.dateTime(localDateOf(service.localDate), "table", { timeZone: "UTC" })}
                                                        {" · "}
                                                        {formatServiceHours(format, services, service)}
                                                    </p>
                                                    <p className="text-muted-foreground">
                                                        {t("assignedCount", { count: assignmentCount })}
                                                        {" · "}
                                                        {t("vacancies", { count: vacancies })}
                                                        {excess > 0 && (
                                                            <>
                                                                {" · "}
                                                                {t("excess", { count: excess })}
                                                            </>
                                                        )}
                                                    </p>
                                                    {confirmationDeadline && (
                                                        <p className="text-muted-foreground">
                                                            {t("confirmBy", {
                                                                date: format.dateTime(localDateOf(confirmationDeadline), "table", {
                                                                    timeZone: "UTC",
                                                                }),
                                                            })}
                                                        </p>
                                                    )}
                                                    {conflicts.length > 0 && (
                                                        <div className="space-y-1 pt-1">
                                                            <p className="font-medium">
                                                                {t("conflictsTitle", { count: conflicts.length })}
                                                            </p>
                                                            {/* The period and reason are in the Schedule editor; here, who and which kind */}
                                                            <ScheduleConflictList items={conflicts} details={{}} />
                                                        </div>
                                                    )}
                                                </li>
                                            ),
                                        )}
                                    </ul>
                                ) : (
                                    <p className="text-sm text-muted-foreground">{t("noReadyDrafts")}</p>
                                )}
                            </section>
                            {preview.blocked.length > 0 && (
                                <section aria-labelledby={blockedHeadingId} className="space-y-2">
                                    <h4 id={blockedHeadingId} className="text-base font-semibold">
                                        {t("blockedDrafts", { count: preview.blocked.length })}
                                    </h4>
                                    <ul className="divide-y rounded-md border">
                                        {preview.blocked.map(({ scheduleId, service, blockers }) => (
                                            <li key={scheduleId} className="space-y-1 p-3 text-base">
                                                <p className="font-medium">{service.name}</p>
                                                <p className="text-muted-foreground">
                                                    {format.dateTime(localDateOf(service.localDate), "table", { timeZone: "UTC" })}
                                                    {" · "}
                                                    {formatServiceHours(format, services, service)}
                                                </p>
                                                <ul className="list-disc pl-5 text-muted-foreground">
                                                    {blockers.map((blocker) => (
                                                        <li key={blocker}>{t(`blockers.${blocker}`)}</li>
                                                    ))}
                                                </ul>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}
                        </section>
                    )}
                </ReviewedPreviewBody>
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={reviewed.applying} onClick={() => reviewed.onOpenChange(false)}>
                        {common("cancel")}
                    </Button>
                    <PendingButton
                        type="button"
                        pending={reviewed.applying}
                        pendingLabel={t("publishing")}
                        disabled={!reviewed.canApply || readyCount === 0}
                        onClick={reviewed.confirm}>
                        {t("confirmPublishMonth", { count: readyCount })}
                    </PendingButton>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
