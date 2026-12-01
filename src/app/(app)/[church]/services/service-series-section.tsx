import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { SelectableServiceMinistry, ServiceSeriesList } from "@/features/services/schemas";
import { formatServiceHours } from "./format-service-hours";
import { ServicePlanSummary } from "./service-plan-summary";
import { EditServiceSeriesDialog, ServiceSeriesDialog } from "./service-series-dialog";
import { PauseServiceSeriesDialog, ResumeServiceSeriesDialog } from "./service-series-pause-dialog";

export async function ServiceSeriesSection({
    churchId,
    timeZone,
    series,
    availableMinistries,
    href,
    canManage,
}: {
    churchId: string;
    timeZone: string;
    series: ServiceSeriesList;
    availableMinistries: readonly SelectableServiceMinistry[];
    href: string;
    canManage: boolean;
}) {
    const [t, format] = await Promise.all([getTranslations("Services"), getFormatter()]);
    const formatDate = (value: string) => format.dateTime(new Date(`${value}T00:00:00Z`), { dateStyle: "long", timeZone: "UTC" });
    const weekdays = Array.from({ length: 7 }, (_, day) => ({
        value: day + 1,
        label: format.dateTime(new Date(Date.UTC(2027, 0, 4 + day)), { weekday: "long", timeZone: "UTC" }),
    }));
    const { pagination } = series;

    return (
        <section aria-labelledby="service-series" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="service-series" className="text-lg font-semibold">
                    {t("series")}
                </h2>
                {canManage && (
                    <ServiceSeriesDialog
                        churchId={churchId}
                        timeZone={timeZone}
                        today={series.today}
                        suggestions={series.suggestions}
                        weekdays={weekdays}
                        availableMinistries={availableMinistries}
                    />
                )}
            </div>
            {series.data.length ? (
                <ul className="divide-y rounded-lg border">
                    {series.data.map((pattern) => {
                        const version = pattern.updatedAt.toISOString();
                        return (
                            <li key={pattern.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                                <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="break-words font-semibold">{pattern.name}</h3>
                                        {pattern.pausedFrom && <Badge variant="outline">{t("paused")}</Badge>}
                                        {pattern.planStatus === "needsReview" && <Badge variant="secondary">{t("planNeedsReview")}</Badge>}
                                    </div>
                                    <p className="text-sm text-muted-foreground">
                                        {weekdays[pattern.weekday - 1].label} · {formatServiceHours(format, t, pattern)} ·{" "}
                                        {t("seriesStarts", { date: formatDate(pattern.effectiveStartDate) })}
                                        {pattern.patternEffectiveDate !== pattern.effectiveStartDate && (
                                            <>
                                                {" · "}
                                                {t("seriesEffective", { date: formatDate(pattern.patternEffectiveDate) })}
                                            </>
                                        )}
                                        {pattern.pausedFrom && (
                                            <>
                                                {" · "}
                                                {t("seriesPausedFrom", { date: formatDate(pattern.pausedFrom) })}
                                            </>
                                        )}
                                        {pattern.resumesOn && (
                                            <>
                                                {" · "}
                                                {t("seriesResumesOn", { date: formatDate(pattern.resumesOn) })}
                                            </>
                                        )}
                                    </p>
                                    <ServicePlanSummary ministries={pattern.ministries} />
                                </div>
                                {canManage && (
                                    <div className="flex flex-wrap gap-2">
                                        <EditServiceSeriesDialog
                                            churchId={churchId}
                                            timeZone={timeZone}
                                            today={series.today}
                                            weekdays={weekdays}
                                            availableMinistries={availableMinistries}
                                            series={{
                                                id: pattern.id,
                                                name: pattern.name,
                                                weekday: pattern.weekday,
                                                startTime: pattern.startTime,
                                                endTime: pattern.endTime,
                                                endsNextDay: pattern.endsNextDay,
                                                effectiveStartDate: pattern.effectiveStartDate,
                                                ministries: pattern.ministries,
                                                version,
                                            }}
                                        />
                                        {pattern.pausedFrom ? (
                                            <ResumeServiceSeriesDialog
                                                churchId={churchId}
                                                today={series.today}
                                                series={{
                                                    id: pattern.id,
                                                    name: pattern.name,
                                                    pausedFrom: pattern.pausedFrom,
                                                    resumesOn: pattern.resumesOn,
                                                    version,
                                                }}
                                            />
                                        ) : (
                                            <PauseServiceSeriesDialog
                                                churchId={churchId}
                                                today={series.today}
                                                series={{
                                                    id: pattern.id,
                                                    name: pattern.name,
                                                    effectiveStartDate: pattern.effectiveStartDate,
                                                    version,
                                                }}
                                            />
                                        )}
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p className="text-muted-foreground">{t(pagination.total ? "emptySeriesPage" : "emptySeries")}</p>
            )}
            <div className="flex gap-2">
                {pagination.page > 1 && (
                    <Link
                        prefetch={false}
                        href={`${href}&seriesPage=${pagination.page - 1}#service-series`}
                        className={buttonVariants({ variant: "outline" })}>
                        {t("previousSeriesPage")}
                    </Link>
                )}
                {pagination.page * pagination.pageSize < pagination.total && (
                    <Link
                        prefetch={false}
                        href={`${href}&seriesPage=${pagination.page + 1}#service-series`}
                        className={buttonVariants({ variant: "outline" })}>
                        {t("nextSeriesPage")}
                    </Link>
                )}
            </div>
        </section>
    );
}
