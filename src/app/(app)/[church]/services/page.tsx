import { Temporal } from "@js-temporal/polyfill";
import { ChevronLeftIcon, ChevronRightIcon, CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listServicesQuery } from "@/features/services/schemas";
import {
    listOccurrenceCoverageOverrides,
    listSelectableServiceMinistries,
    listServiceSeries,
    listServices,
} from "@/features/services/service";
import { paginationQuery } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { formatServiceHours } from "./format-service-hours";
import { ResolveTimeDialog } from "./resolve-time-dialog";
import { ServiceDialog } from "./service-dialog";
import { ServiceLifecycleButtons } from "./service-lifecycle-buttons";
import { ServicePlanSummary } from "./service-plan-summary";
import { ServiceSeriesSection } from "./service-series-section";

export async function generateMetadata() {
    const t = await getTranslations("Services");
    return { title: t("title") };
}

type Props = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const civilDate = (value: Temporal.PlainDate) => new Date(`${value}T00:00:00Z`);

export default async function ServicesPage({ params, searchParams }: Props) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:services")) notFound();
    const search = await searchParams;
    const query = listServicesQuery.catch(listServicesQuery.parse({})).parse(search);
    const seriesPage = z.coerce.number().int().min(1).catch(1).parse(search.seriesPage);
    const canManage = can(context, "church:manage-services");
    const [{ month, data, days, pagination }, series, availableMinistries, t, format] = await Promise.all([
        listServices(context, query),
        listServiceSeries(context, paginationQuery.parse({ page: seriesPage })),
        canManage ? listSelectableServiceMinistries(context) : Promise.resolve([]),
        getTranslations("Services"),
        getFormatter(),
    ]);
    const seriesOverrides = canManage ? await listOccurrenceCoverageOverrides(context, data) : new Map();
    const href = `/${context.church.slug}/services`;
    const pageHref = (page: number) => `${href}?month=${month}&page=${page}&seriesPage=${seriesPage}`;
    const firstDay = Temporal.PlainDate.from(`${month}-01`);
    const calendarStart = firstDay.subtract({ days: firstDay.dayOfWeek - 1 });
    const weekCount = Math.ceil((firstDay.dayOfWeek - 1 + firstDay.daysInMonth) / 7);
    const monthTitle = format.dateTime(civilDate(firstDay), { month: "long", year: "numeric", timeZone: "UTC" });
    const daysByDate = new Map(days.map((day) => [day.localDate, day]));
    const previousMonth = firstDay.subtract({ months: 1 }).toPlainYearMonth();
    const nextMonth = firstDay.add({ months: 1 }).toPlainYearMonth();

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <h1 className="type-title">{t("title")}</h1>
                {canManage && (
                    <ServiceDialog
                        churchId={context.church.id}
                        href={href}
                        month={month}
                        timeZone={context.church.timeZone}
                        availableMinistries={availableMinistries}
                    />
                )}
            </div>
            <section aria-labelledby="service-month" className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                    <h2 id="service-month" className="text-lg font-semibold">
                        {monthTitle}
                    </h2>
                    <div className="flex gap-2">
                        {previousMonth.year > 0 && (
                            <Link
                                prefetch={false}
                                href={`${href}?month=${previousMonth}`}
                                className={buttonVariants({ variant: "outline", size: "icon" })}
                                aria-label={t("previousMonth")}>
                                <ChevronLeftIcon />
                            </Link>
                        )}
                        {nextMonth.year <= 9999 && (
                            <Link
                                prefetch={false}
                                href={`${href}?month=${nextMonth}`}
                                className={buttonVariants({ variant: "outline", size: "icon" })}
                                aria-label={t("nextMonth")}>
                                <ChevronRightIcon />
                            </Link>
                        )}
                    </div>
                </div>
                <div className="overflow-hidden rounded-lg border">
                    <table aria-labelledby="service-month" className="w-full table-fixed text-center text-sm">
                        <thead className="bg-muted">
                            <tr>
                                {Array.from({ length: 7 }, (_, day) => (
                                    <th key={day} scope="col" className="p-2 font-medium">
                                        {format.dateTime(civilDate(calendarStart.add({ days: day })), {
                                            weekday: "short",
                                            timeZone: "UTC",
                                        })}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {Array.from({ length: weekCount }, (_, week) => (
                                <tr key={week} className="border-t">
                                    {Array.from({ length: 7 }, (_, day) => {
                                        const date = calendarStart.add({ days: week * 7 + day });
                                        const summary = daysByDate.get(date.toString());
                                        const pendingSummary =
                                            summary &&
                                            [
                                                summary.pendingStartCount
                                                    ? t("dayPendingStart", { count: summary.pendingStartCount })
                                                    : null,
                                                summary.pendingEndCount ? t("dayPendingEnd", { count: summary.pendingEndCount }) : null,
                                            ]
                                                .filter(Boolean)
                                                .join(" · ");
                                        return (
                                            <td key={day} className="h-14 align-top p-1">
                                                {date.month === firstDay.month && (
                                                    <>
                                                        <time dateTime={date.toString()}>{format.number(date.day)}</time>
                                                        {summary && (
                                                            <span className="mx-auto flex w-fit items-center gap-1 rounded-full bg-secondary px-2 font-medium text-secondary-foreground">
                                                                <span aria-hidden>{format.number(summary.count)}</span>
                                                                <span className="sr-only">{t("dayCount", { count: summary.count })}</span>
                                                                {pendingSummary && (
                                                                    <span title={pendingSummary} className="inline-flex">
                                                                        <CircleAlertIcon className="size-3" aria-hidden />
                                                                        <span className="sr-only">{pendingSummary}</span>
                                                                    </span>
                                                                )}
                                                            </span>
                                                        )}
                                                    </>
                                                )}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
            <section aria-labelledby="service-list" className="space-y-4">
                <h2 id="service-list" className="text-lg font-semibold">
                    {t("list")}
                </h2>
                {data.length === 0 ? (
                    <p className="text-muted-foreground">{pagination.total ? t("emptyPage") : t("empty")}</p>
                ) : (
                    <ul className="divide-y rounded-lg border">
                        {data.map((service) => {
                            const date = format.dateTime(civilDate(Temporal.PlainDate.from(service.localDate)), {
                                dateStyle: "long",
                                timeZone: "UTC",
                            });
                            const { start, end } = service.pendingTimes;
                            const pending = service.timeStatus === "pending";
                            const cancelled = service.status === "cancelled";
                            const version = service.updatedAt.toISOString();
                            return (
                                <li key={service.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                                    <div className="min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="break-words font-semibold">{service.name}</h3>
                                            {service.seriesId && (
                                                <Badge variant="outline">
                                                    {t(service.exceptionFields.length ? "seriesException" : "seriesOccurrence")}
                                                </Badge>
                                            )}
                                            {cancelled && <Badge variant="outline">{t("cancelled")}</Badge>}
                                            {pending && <Badge variant="secondary">{t("timePending")}</Badge>}
                                            {service.planStatus === "needsReview" && (
                                                <Badge variant="secondary">{t("planNeedsReview")}</Badge>
                                            )}
                                        </div>
                                        <p className="text-sm text-muted-foreground">
                                            {date} · {formatServiceHours(format, t, service)} · {service.timeZone}
                                        </p>
                                        {start && (
                                            <p className="text-sm text-muted-foreground">
                                                {t(start.reason === "skipped" ? "startSkipped" : "startRepeated")}
                                            </p>
                                        )}
                                        {end && (
                                            <p className="text-sm text-muted-foreground">
                                                {t(
                                                    (
                                                        {
                                                            skipped: "endSkipped",
                                                            repeated: "endRepeated",
                                                            outOfOrder: "endOutOfOrder",
                                                        } as const
                                                    )[end.reason],
                                                )}
                                            </p>
                                        )}
                                        <ServicePlanSummary ministries={service.ministries} />
                                    </div>
                                    {canManage && !service.hasStarted && (
                                        <div className="flex flex-wrap gap-2">
                                            {pending && (
                                                <ResolveTimeDialog
                                                    churchId={context.church.id}
                                                    service={{
                                                        id: service.id,
                                                        name: service.name,
                                                        timeZone: service.timeZone,
                                                        pendingTimes: service.pendingTimes,
                                                        version,
                                                    }}
                                                />
                                            )}
                                            <ServiceDialog
                                                churchId={context.church.id}
                                                href={href}
                                                month={month}
                                                timeZone={service.timeZone}
                                                availableMinistries={availableMinistries}
                                                service={{
                                                    id: service.id,
                                                    seriesId: service.seriesId,
                                                    name: service.name,
                                                    localDate: service.localDate,
                                                    startTime: service.startTime,
                                                    endTime: service.endTime,
                                                    endsNextDay: service.endsNextDay,
                                                    ministries: service.ministries,
                                                    seriesOverrides: seriesOverrides.get(service.id),
                                                    version,
                                                }}
                                            />
                                            <ServiceLifecycleButtons
                                                churchId={context.church.id}
                                                id={service.id}
                                                name={service.name}
                                                cancelled={cancelled}
                                                isSeriesOccurrence={Boolean(service.seriesId)}
                                                version={version}
                                            />
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                )}
                <div className="flex gap-2">
                    {pagination.page > 1 && (
                        <Link prefetch={false} href={pageHref(pagination.page - 1)} className={buttonVariants({ variant: "outline" })}>
                            {t("previousPage")}
                        </Link>
                    )}
                    {pagination.page * pagination.pageSize < pagination.total && (
                        <Link prefetch={false} href={pageHref(pagination.page + 1)} className={buttonVariants({ variant: "outline" })}>
                            {t("nextPage")}
                        </Link>
                    )}
                </div>
            </section>
            <ServiceSeriesSection
                churchId={context.church.id}
                timeZone={context.church.timeZone}
                series={series}
                availableMinistries={availableMinistries}
                href={`${href}?month=${month}&page=${pagination.page}`}
                canManage={canManage}
            />
            <WelcomePhrase subject="services" />
        </>
    );
}
