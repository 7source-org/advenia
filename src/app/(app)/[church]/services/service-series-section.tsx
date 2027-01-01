import { getFormatter, getTranslations } from "next-intl/server";
import { formatLocalDate } from "@/components/format-local-date";
import { AddressPager } from "@/components/pager";
import { Badge } from "@/components/ui/badge";
import type { SelectableServiceMinistry, ServiceSeriesList } from "@/features/services/schemas";
import { formatServiceHours } from "./format-service-hours";
import { ServicePlanSummary } from "./service-plan-summary";
import { CreateServiceSeriesDialog, EditServiceSeriesDialog } from "./service-series-dialog";
import { PauseServiceSeriesDialog, ResumeServiceSeriesDialog } from "./service-series-pause-dialog";

export async function ServiceSeriesSection({
    churchId,
    timeZone,
    series,
    availableMinistries,
    canManage,
}: {
    churchId: string;
    timeZone: string;
    series: ServiceSeriesList;
    availableMinistries: readonly SelectableServiceMinistry[];
    canManage: boolean;
}) {
    const [t, format] = await Promise.all([getTranslations("Services"), getFormatter()]);
    const formatDate = (value: string) => formatLocalDate(format, value, "text");
    const weekdays = Array.from({ length: 7 }, (_, day) => ({
        value: day + 1,
        label: format.dateTime(new Date(Date.UTC(2027, 0, 4 + day)), { weekday: "long", timeZone: "UTC" }),
    }));

    return (
        <section aria-labelledby="service-series" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="service-series" className="type-heading">
                    {t("series")}
                </h2>
                {canManage && (
                    <CreateServiceSeriesDialog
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
                <ul className="divide-y rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border">
                    {series.data.map((pattern) => {
                        const version = pattern.updatedAt.toISOString();
                        return (
                            <li key={pattern.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                                <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="break-words font-semibold">{pattern.name}</h3>
                                        {pattern.pausedFrom && <Badge variant="outline">{t("paused")}</Badge>}
                                        {pattern.planStatus === "needsReview" && <Badge variant="warning">{t("planNeedsReview")}</Badge>}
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
                                                effectiveStartDate: pattern.effectiveStartDate,
                                                patterns: pattern.patterns,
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
                <p className="text-muted-foreground">{t("emptySeries")}</p>
            )}
            <AddressPager pagination={series.pagination} param="seriesPage" startsAt="service-series" />
        </section>
    );
}
