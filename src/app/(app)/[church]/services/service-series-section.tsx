import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import type { ServiceSeriesList } from "@/features/services/schemas";
import { ServiceSeriesDialog } from "./service-series-dialog";

export async function ServiceSeriesSection({
    churchId,
    timeZone,
    series,
    href,
    canManage,
}: {
    churchId: string;
    timeZone: string;
    series: ServiceSeriesList;
    href: string;
    canManage: boolean;
}) {
    const [t, format] = await Promise.all([getTranslations("Services"), getFormatter()]);
    const weekdays = Array.from({ length: 7 }, (_, day) => ({
        value: day + 1,
        label: format.dateTime(new Date(Date.UTC(2027, 0, 4 + day)), { weekday: "long", timeZone: "UTC" }),
    }));
    const hours = (time: string) => format.dateTime(new Date(`2000-01-01T${time}:00Z`), { timeStyle: "short", timeZone: "UTC" });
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
                    />
                )}
            </div>
            {series.data.length ? (
                <ul className="divide-y rounded-lg border">
                    {series.data.map((pattern) => (
                        <li key={pattern.id} className="p-4">
                            <h3 className="break-words font-semibold">{pattern.name}</h3>
                            <p className="text-sm text-muted-foreground">
                                {weekdays[pattern.weekday - 1].label} ·{" "}
                                {t(pattern.endsNextDay ? "overnightHours" : "hours", {
                                    start: hours(pattern.startTime),
                                    end: hours(pattern.endTime),
                                })}{" "}
                                ·{" "}
                                {t("seriesStarts", {
                                    date: format.dateTime(new Date(`${pattern.effectiveStartDate}T00:00:00Z`), {
                                        dateStyle: "long",
                                        timeZone: "UTC",
                                    }),
                                })}
                            </p>
                        </li>
                    ))}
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
