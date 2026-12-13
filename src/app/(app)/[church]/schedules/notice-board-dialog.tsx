"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { FileDownload } from "@/components/file-download";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MonthlySchedule } from "@/features/schedules/schemas";
import type { ServiceSummary } from "@/features/services/schemas";
import { formatServiceHours } from "../services/format-service-hours";
import { previewMonthlySheetAction } from "./actions";

type Preview = { services: ServiceSummary[]; unpublished: MonthlySchedule["unpublished"] };

/** Services told apart by their date and hours. */
function ServiceList({ services }: { services: readonly ServiceSummary[] }) {
    const t = useTranslations("Services");
    const format = useFormatter();
    return (
        <ul className="list-disc pl-5">
            {services.map((service) => (
                <li key={service.id} className="break-words">
                    {service.name}
                    {" · "}
                    {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" })}
                    {" · "}
                    {formatServiceHours(format, t, service)}
                </li>
            ))}
        </ul>
    );
}

/**
 * Generating the month's sheet of a Ministry for the notice board, from its `/api/v1` route, with what to know before
 * printing it: the Services with no Published Schedule, and those whose hours are under review. Neither blocks it.
 */
export function NoticeBoardDialog({
    churchId,
    month,
    ministries,
    selectedMinistryId,
}: {
    churchId: string;
    month: string;
    ministries: readonly { ministryId: string; name: string }[];
    selectedMinistryId?: string;
}) {
    const t = useTranslations("NoticeBoard");
    const schedules = useTranslations("Schedules");
    const common = useTranslations("Common");
    const format = useFormatter();
    const selectId = useId();
    const initial = ministries.find(({ ministryId }) => ministryId === selectedMinistryId) ?? ministries[0]!;

    const [open, setOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const [ministryId, setMinistryId] = useState(initial.ministryId);
    const [preview, setPreview] = useState<Preview | null>(null);

    function choose(chosen: string) {
        setMinistryId(chosen);
        setPreview(null);
        startTransition(async () => {
            const result = await previewMonthlySheetAction(churchId, { month, ministryId: chosen });
            if (result.ok) setPreview(result.data);
            else toast.error(result.error);
        });
    }

    const underReview = preview?.services.filter(({ timeStatus }) => timeStatus === "pending") ?? [];
    const monthLabel = format.dateTime(new Date(`${month}-01T00:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next) choose(initial.ministryId);
            }}>
            <DialogTrigger render={<Button variant="outline" />}>{t("sheet.title")}</DialogTrigger>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("month.title", { month: monthLabel })}</DialogTitle>
                    <DialogDescription>{t("month.description")}</DialogDescription>
                </DialogHeader>
                <Field>
                    <FieldLabel htmlFor={selectId}>{schedules("ministry")}</FieldLabel>
                    <Select
                        items={Object.fromEntries(ministries.map(({ ministryId: id, name }) => [id, name]))}
                        value={ministryId}
                        disabled={pending}
                        onValueChange={(value) => value && choose(String(value))}>
                        <SelectTrigger id={selectId} className="w-full">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {ministries.map(({ ministryId: id, name }) => (
                                <SelectItem key={id} value={id}>
                                    {name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </Field>
                <div className="max-h-80 space-y-3 overflow-y-auto" aria-busy={pending} aria-live="polite">
                    {pending && <p className="text-muted-foreground">{common("pleaseWait")}</p>}
                    {preview && preview.services.length === 0 && <p>{t("month.nothing")}</p>}
                    {underReview.length > 0 && (
                        <div className="space-y-1">
                            <p>{t("month.timePending")}</p>
                            <ServiceList services={underReview} />
                        </div>
                    )}
                    {preview && preview.unpublished.length > 0 && (
                        <div className="space-y-1">
                            <p>{t(preview.services.length > 0 ? "month.unpublished" : "month.notPublishedYet")}</p>
                            <ServiceList services={preview.unpublished} />
                        </div>
                    )}
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                        {common("cancel")}
                    </Button>
                    {preview && preview.services.length > 0 && (
                        <FileDownload
                            primary
                            path={`/api/v1/churches/${churchId}/schedules/monthly?${new URLSearchParams({ month, ministryId })}`}
                            format="pdf"
                            fallbackName="monthly-schedule.pdf"
                            texts={{ label: t("sheet.download"), failed: t("sheet.failed"), tooMany: t("sheet.tooMany") }}
                        />
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
