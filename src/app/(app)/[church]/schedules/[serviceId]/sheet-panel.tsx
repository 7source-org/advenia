import { getTranslations } from "next-intl/server";
import { FileDownload } from "@/components/file-download";
import type { UnifiedSchedule } from "@/features/schedules/schemas";
import { MinistryNames } from "./ministry-names";

/**
 * Generating the Unified Schedule's sheet for the notice board, from its `/api/v1` route (`path`), with what to know
 * before printing it beside the button: who has not published, and hours under review. Neither blocks it.
 */
export async function SheetPanel({ path, schedule }: { path: string; schedule: Pick<UnifiedSchedule, "service" | "unpublished"> }) {
    const t = await getTranslations("NoticeBoard.sheet");
    const { service, unpublished } = schedule;
    return (
        <section aria-labelledby="notice-board-sheet" className="space-y-3 rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                    <h2 id="notice-board-sheet" className="font-semibold">
                        {t("title")}
                    </h2>
                    <p className="text-sm text-muted-foreground">{t("description")}</p>
                </div>
                <FileDownload
                    path={path}
                    format="pdf"
                    fallbackName="unified-schedule.pdf"
                    texts={{ label: t("download"), failed: t("failed"), tooMany: t("tooMany") }}
                />
            </div>
            {service.timeStatus === "pending" && <p className="text-base">{t("timePending")}</p>}
            {unpublished.length > 0 && (
                <div className="space-y-1 text-base">
                    <p>{t("unpublished")}</p>
                    <MinistryNames ministries={unpublished} />
                </div>
            )}
        </section>
    );
}
