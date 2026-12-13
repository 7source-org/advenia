"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { FileDownload } from "@/components/file-download";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MonthSheetsPreview } from "@/features/schedules/schemas";
import { formatServiceHours } from "../services/format-service-hours";
import { previewNoticeBoardAction } from "./actions";

/** What stands for the whole month among the Ministries' ids: every Ministry's sheet, or every Service's. */
const WHOLE_MONTH = ["everyMinistry", "everyService"] as const;
const isWholeMonth = (choice: string) => WHOLE_MONTH.some((whole) => whole === choice);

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
                    {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" })}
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
    const format = useFormatter();
    const selectId = useId();
    const options = [
        ...(wholeMonth ? WHOLE_MONTH.map((value) => ({ value: value as string, label: t(`month.${value}`) })) : []),
        ...ministries.map(({ ministryId, name }) => ({ value: ministryId, label: name })),
    ];
    // The Ministry being looked at; with no filter, every one of them where it can be printed
    const initial = (options.find(({ value }) => value === selectedMinistryId) ?? options[0]!).value;

    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const [choice, setChoice] = useState(initial);
    const [preview, setPreview] = useState<MonthSheetsPreview | null>(null);

    function choose(chosen: string) {
        setChoice(chosen);
        setPreview(null);
        startTransition(async () => {
            const result = await previewNoticeBoardAction(churchId, month, isWholeMonth(chosen) ? undefined : chosen);
            if (result.ok) setPreview(result.data);
            else toast.error(result.error);
        });
    }

    const schedules = `/api/v1/churches/${churchId}/schedules`;
    const path =
        choice === "everyService"
            ? `${schedules}/unified?${new URLSearchParams({ month })}`
            : `${schedules}/monthly?${new URLSearchParams({ month, ...(choice !== "everyMinistry" && { ministryId: choice }) })}`;
    const printable = preview !== null && preview.published.length > 0;
    const underReview = preview?.published.filter(({ timeStatus }) => timeStatus === "pending") ?? [];
    const unpublished = preview?.unpublished ?? [];
    const byMinistry = isWholeMonth(choice);
    const monthLabel = format.dateTime(new Date(`${month}-01T00:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next) choose(initial);
            }}>
            <DialogTrigger render={<Button variant="outline" />}>{t("sheet.title")}</DialogTrigger>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("month.title", { month: monthLabel })}</DialogTitle>
                    <DialogDescription>{t("month.description")}</DialogDescription>
                </DialogHeader>
                <Field>
                    <FieldLabel htmlFor={selectId}>{t("month.what")}</FieldLabel>
                    <Select
                        items={Object.fromEntries(options.map(({ value, label }) => [value, label]))}
                        value={choice}
                        disabled={pending}
                        onValueChange={(value) => value && choose(String(value))}>
                        <SelectTrigger id={selectId} className="w-full">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {options.map(({ value, label }) => (
                                <SelectItem key={value} value={value}>
                                    {label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </Field>
                <div className="max-h-80 space-y-3 overflow-y-auto" aria-busy={pending} aria-live="polite">
                    {pending && <p className="text-muted-foreground">{common("pleaseWait")}</p>}
                    {preview && !printable && <p>{t("month.nothing")}</p>}
                    {underReview.length > 0 && (
                        <div className="space-y-1">
                            <p>{t("month.timePending")}</p>
                            <ServiceList entries={underReview.map((service) => ({ service }))} />
                        </div>
                    )}
                    {unpublished.length > 0 && (
                        <div className="space-y-1">
                            <p>
                                {t(!printable ? "month.notPublishedYet" : byMinistry ? "month.unpublishedByMinistry" : "month.unpublished")}
                            </p>
                            <ServiceList entries={byMinistry ? unpublished : unpublished.map(({ service }) => ({ service }))} />
                        </div>
                    )}
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                        {common("cancel")}
                    </Button>
                    {printable && (
                        <FileDownload
                            primary
                            path={path}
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
