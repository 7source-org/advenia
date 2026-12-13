import { getTranslations } from "next-intl/server";
import { ReportDownload } from "@/components/report-download";
import type { UnifiedSchedule } from "@/features/schedules/schemas";

/**
 * Generating the Unified Schedule's sheet for the notice board, from its `/api/v1` route (`path`), with what to know
 * before printing it beside the button: who has not published, and hours under review. Neither blocks it.
 */
export async function SheetPanel({ path, schedule }: { path: string; schedule: Pick<UnifiedSchedule, "service" | "unpublished"> }) {
    const t = await getTranslations("NoticeBoard.sheet");
    const { service, unpublished } = schedule;
    return (
        <section aria-labelledby="notice-board-sheet" className="space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                    <h2 id="notice-board-sheet" className="font-semibold">
                        {t("title")}
                    </h2>
                    <p className="text-sm text-muted-foreground">{t("description")}</p>
                </div>
                <ReportDownload
                    path={path}
                    format="pdf"
                    fallbackName="unified-schedule.pdf"
                    texts={{ label: t("download"), failed: t("failed"), tooMany: t("tooMany") }}
                />
            </div>
            {service.timeStatus === "pending" && <p className="text-sm">{t("timePending")}</p>}
            {unpublished.length > 0 && (
                <div className="space-y-1 text-sm">
                    <p>{t("unpublished")}</p>
                    <ul className="list-disc pl-5">
                        {unpublished.map(({ ministryId, name }) => (
                            <li key={ministryId} className="break-words">
                                {name}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
}
