"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import { FileDownload } from "@/components/file-download";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MonthSheetsPreview } from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { formatServiceHours } from "../services/format-service-hours";
import { previewMonthSheetsAction } from "./actions";
import { ReviewedPreviewBody } from "./reviewed-preview-body";
import { useReviewedPreview } from "./use-reviewed-preview";

/** A file the dialog may generate: where it comes from, and the Ministry it is about (none: the whole month). */
type Choice = { value: string; label: string; path: string; ministryId?: string };

type Entry = Pick<MonthSheetsPreview["unpublished"][number], "service"> & Partial<MonthSheetsPreview["unpublished"][number]>;

/** Services told apart by their date and hours, each with the Ministries that matter there, if given. */
function ServiceList({ entries }: { entries: readonly Entry[] }) {
    const t = useTranslations("Services");
    const format = useFormatter();
    return (
        <ul className="list-disc pl-5">
            {entries.map(({ service, ministries }) => (
                <li key={service.id} className="break-words">
                    {service.name}
                    {" · "}
                    {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), "table", { timeZone: "UTC" })}
                    {" · "}
                    {formatServiceHours(format, t, service)}
                    {ministries && <span className="block text-muted-foreground">{format.list(ministries.map(({ name }) => name))}</span>}
                </li>
            ))}
        </ul>
    );
}

/**
 * Generating the month's sheets for the notice board, from their `/api/v1` routes: one Ministry's and, for whoever may
 * print the `wholeMonth`, every Ministry's or every Service's in one file. What to know before printing comes first: what
 * is not published, and the Services whose hours are under review. Neither blocks it.
 */
export function NoticeBoardDialog({
    churchId,
    month,
    ministries,
    selectedMinistryId,
    wholeMonth,
}: {
    churchId: string;
    month: string;
    ministries: readonly { ministryId: string; name: string }[];
    selectedMinistryId?: string;
    wholeMonth: boolean;
}) {
    const t = useTranslations("NoticeBoard");
    const common = useTranslations("Common");
    const call = useServerAction();
    const format = useFormatter();
    const selectId = useId();
    const pathOf = (sheets: "monthly" | "unified", query?: { ministryId: string }) =>
        `/api/v1/churches/${churchId}/schedules/${sheets}?${new URLSearchParams({ month, ...query })}`;
    const choices: Choice[] = [
        ...(wholeMonth
            ? [
                  { value: "everyMinistry", label: t("month.everyMinistry"), path: pathOf("monthly") },
                  { value: "everyService", label: t("month.everyService"), path: pathOf("unified") },
              ]
            : []),
        ...ministries.map(({ ministryId, name }) => ({
            value: ministryId,
            label: name,
            path: pathOf("monthly", { ministryId }),
            ministryId,
        })),
    ];
    // The Ministry being looked at; with no filter, every one of them where it can be printed
    const initial = choices.find(({ ministryId }) => ministryId && ministryId === selectedMinistryId) ?? choices[0]!;
    const choiceOf = (value: string) => choices.find((option) => option.value === value) ?? initial;

    const reviewed = useReviewedPreview<string, MonthSheetsPreview>({
        initialTarget: initial.value,
        read: (value) => call(previewMonthSheetsAction, churchId, { month, ministryId: choiceOf(value).ministryId }),
    });

    const choice = choiceOf(reviewed.target);
    const printable = reviewed.preview !== undefined && reviewed.preview.published.length > 0;
    const byMinistry = !choice.ministryId;
    const monthLabel = format.dateTime(new Date(`${month}-01T00:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });

    return (
        <Dialog open={reviewed.open} onOpenChange={reviewed.onOpenChange}>
            <DialogTrigger render={<Button variant="outline" />}>{t("sheet.title")}</DialogTrigger>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("month.title", { month: monthLabel })}</DialogTitle>
                    <DialogDescription>{t("month.description")}</DialogDescription>
                </DialogHeader>
                <Field>
                    <FieldLabel htmlFor={selectId}>{t("month.what")}</FieldLabel>
                    <Select
                        items={Object.fromEntries(choices.map(({ value, label }) => [value, label]))}
                        value={choice.value}
                        onValueChange={(value) => {
                            if (typeof value === "string" && value !== choice.value) {
                                reviewed.select(value);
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
                <ReviewedPreviewBody
                    state={reviewed.state}
                    announce={(data) => t("month.summary", { count: data.published.length })}
                    onRetry={reviewed.retry}>
                    {(preview) => {
                        const hasPrintable = preview.published.length > 0;
                        const underReview = preview.published.filter(({ timeStatus }) => timeStatus === "pending");
                        return (
                            <div className="space-y-3">
                                {!hasPrintable && <p>{t("month.nothing")}</p>}
                                {underReview.length > 0 && (
                                    <div className="space-y-1">
                                        <p>{t("month.timePending")}</p>
                                        <ServiceList entries={underReview.map((service) => ({ service }))} />
                                    </div>
                                )}
                                {preview.unpublished.length > 0 && (
                                    <div className="space-y-1">
                                        <p>
                                            {t(
                                                !hasPrintable
                                                    ? "month.notPublishedYet"
                                                    : byMinistry
                                                      ? "month.unpublishedByMinistry"
                                                      : "month.unpublished",
                                            )}
                                        </p>
                                        <ServiceList
                                            entries={
                                                byMinistry ? preview.unpublished : preview.unpublished.map(({ service }) => ({ service }))
                                            }
                                        />
                                    </div>
                                )}
                            </div>
                        );
                    }}
                </ReviewedPreviewBody>
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => reviewed.onOpenChange(false)}>
                        {common("cancel")}
                    </Button>
                    {printable && (
                        <FileDownload
                            variant="default"
                            size="default"
                            path={choice.path}
                            format="pdf"
                            fallbackName="notice-board.pdf"
                            texts={{ label: t("sheet.download"), failed: t("sheet.failed"), tooMany: t("sheet.tooMany") }}
                        />
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
