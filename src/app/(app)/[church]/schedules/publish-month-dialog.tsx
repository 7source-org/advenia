"use client";

import { useId, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { type MonthPublishPreview, monthPublishPreviewSchema } from "@/features/schedules/schemas";
import { formatServiceHours } from "../services/format-service-hours";
import { previewMonthlyPublicationAction, publishMonthSchedulesAction } from "./actions";
import { ScheduleConflictList } from "./conflict-list";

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
    const format = useFormatter();
    const selectId = useId();

    const defaultMinistryId =
        ministries.find(({ ministryId }) => ministryId === selectedMinistryId)?.ministryId ?? ministries[0]?.ministryId ?? "";

    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const [ministryId, setMinistryId] = useState(defaultMinistryId);
    const [preview, setPreview] = useState<MonthPublishPreview | null>(null);
    const [staleNotice, setStaleNotice] = useState(false);

    function loadPreview(targetMinistryId: string) {
        setMinistryId(targetMinistryId);
        setStaleNotice(false);
        startTransition(async () => {
            const result = await previewMonthlyPublicationAction(churchId, month, targetMinistryId);
            if (result.ok) setPreview(result.data);
            else toast.error(result.error);
        });
    }

    function confirmPublish() {
        if (!preview || !preview.ready.length) return;
        startTransition(async () => {
            const result = await publishMonthSchedulesAction(churchId, {
                month: preview.month,
                ministryId: preview.ministry.ministryId,
                selection: preview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
            });
            if (result.ok) {
                setOpen(false);
                toast.success(t("monthPublishedToast", { count: result.data.published.length }));
                return;
            }
            if (
                result.code === "SCHEDULE_PREVIEW_STALE" &&
                result.details &&
                typeof result.details === "object" &&
                "preview" in result.details
            ) {
                const updated = monthPublishPreviewSchema.safeParse(result.details.preview);
                if (updated.success) {
                    setPreview(updated.data);
                    setStaleNotice(true);
                    return;
                }
            }
            toast.error(result.error);
        });
    }

    const monthLabel = format.dateTime(localDateOf(`${month}-01`), { month: "long", year: "numeric", timeZone: "UTC" });

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (pending) return;
                setOpen(next);
                if (next && defaultMinistryId) {
                    setPreview(null);
                    loadPreview(defaultMinistryId);
                }
            }}>
            <DialogTrigger render={<Button variant="default" />}>{t("publishMonth")}</DialogTrigger>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("publishMonthTitle", { month: monthLabel })}</DialogTitle>
                    <DialogDescription>{t("publishMonthDescription")}</DialogDescription>
                </DialogHeader>
                {ministries.length > 1 && (
                    <Field>
                        <FieldLabel htmlFor={selectId}>{t("ministry")}</FieldLabel>
                        {/* eslint-disable-next-line no-restricted-syntax -- native select kept for existing Playwright selectOption flow */}
                        <select
                            id={selectId}
                            value={ministryId}
                            disabled={pending}
                            onChange={(event) => loadPreview(event.target.value)}
                            className="h-9 rounded-md border bg-background px-2 text-sm">
                            {ministries.map(({ ministryId: id, name }) => (
                                <option key={id} value={id}>
                                    {name}
                                </option>
                            ))}
                        </select>
                    </Field>
                )}
                {staleNotice && (
                    <p role="alert" className="rounded-lg bg-secondary p-3 text-sm text-secondary-foreground">
                        {t("previewStaleNotice")}
                    </p>
                )}
                <div className="max-h-80 space-y-4 overflow-y-auto" aria-busy={pending}>
                    {preview ? (
                        <>
                            <section aria-labelledby="ready-drafts" className="space-y-2">
                                <h3 id="ready-drafts" className="text-sm font-semibold">
                                    {t("readyToPublish", { count: preview.ready.length })}
                                </h3>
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
                                                <li key={scheduleId} className="space-y-0.5 p-3 text-sm">
                                                    <p className="font-medium">{service.name}</p>
                                                    <p className="text-muted-foreground">
                                                        {format.dateTime(localDateOf(service.localDate), {
                                                            dateStyle: "medium",
                                                            timeZone: "UTC",
                                                        })}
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
                                                                date: format.dateTime(localDateOf(confirmationDeadline), {
                                                                    dateStyle: "medium",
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
                                <section aria-labelledby="blocked-drafts" className="space-y-2">
                                    <h3 id="blocked-drafts" className="text-sm font-semibold">
                                        {t("blockedDrafts", { count: preview.blocked.length })}
                                    </h3>
                                    <ul className="divide-y rounded-md border">
                                        {preview.blocked.map(({ scheduleId, service, blockers }) => (
                                            <li key={scheduleId} className="space-y-1 p-3 text-sm">
                                                <p className="font-medium">{service.name}</p>
                                                <p className="text-muted-foreground">
                                                    {format.dateTime(localDateOf(service.localDate), {
                                                        dateStyle: "medium",
                                                        timeZone: "UTC",
                                                    })}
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
                        </>
                    ) : (
                        <p className="text-sm text-muted-foreground">{common("pleaseWait")}</p>
                    )}
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
                        {common("cancel")}
                    </Button>
                    <Button type="button" disabled={pending || !preview?.ready.length} onClick={confirmPublish}>
                        {t("confirmPublishMonth", { count: preview?.ready.length ?? 0 })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
