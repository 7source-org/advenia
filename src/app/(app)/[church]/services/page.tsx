import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { formatLocalDate } from "@/components/format-local-date";
import { AddressPager } from "@/components/pager";
import { Slide } from "@/components/slide";
import { Badge } from "@/components/ui/badge";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { churchToday } from "@/features/services/local-time";
import { listServicesQuery } from "@/features/services/schemas";
import {
    listOccurrenceCoverageOverrides,
    listSelectableServiceMinistries,
    listServiceSeries,
    listServices,
} from "@/features/services/service";
import { withMessages } from "@/i18n/area-messages";
import { pageOrLast, paginationQuery } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { MonthNavigation } from "../month-navigation";
import { formatServiceHours } from "./format-service-hours";
import { ResolveTimeDialog } from "./resolve-time-dialog";
import { ServiceCalendar } from "./service-calendar";
import { CreateServiceDialog, EditServiceDialog } from "./service-dialog";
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

async function ServicesPage({ params, searchParams }: Props) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:services")) notFound();
    const search = await searchParams;
    const query = listServicesQuery.catch(listServicesQuery.parse({})).parse(search);
    const seriesPage = z.coerce.number().int().min(1).catch(1).parse(search.seriesPage);
    const canManage = can(context, "church:manage-services");
    const services = pageOrLast((asked) => listServices(context, asked), query);
    const [{ month, data, days, pagination }, seriesOverrides, series, availableMinistries, t, format] = await Promise.all([
        services,
        canManage ? services.then((read) => listOccurrenceCoverageOverrides(context, read.data)) : new Map(),
        pageOrLast((asked) => listServiceSeries(context, asked), paginationQuery.parse({ page: seriesPage })),
        canManage ? listSelectableServiceMinistries(context) : [],
        getTranslations("Services"),
        getFormatter(),
    ]);
    const href = `/${context.church.slug}/services`;

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <h1 className="type-title">{t("title")}</h1>
                {canManage && (
                    <CreateServiceDialog
                        churchId={context.church.id}
                        href={href}
                        month={month}
                        timeZone={context.church.timeZone}
                        availableMinistries={availableMinistries}
                    />
                )}
            </div>
            <section aria-labelledby="service-month" className="space-y-4">
                <MonthNavigation
                    month={month}
                    currentMonth={churchToday(context).toPlainYearMonth().toString()}
                    titleId="service-month"
                    baseHref={href}
                />
                <Slide group="services" id={month} className="space-y-6">
                    <ServiceCalendar month={month} days={days} titleId="service-month" />
                    <section aria-labelledby="service-list" className="space-y-4">
                        <h2 id="service-list" className="type-heading">
                            {t("list")}
                        </h2>
                        {data.length === 0 ? (
                            <p className="text-muted-foreground">{t("empty")}</p>
                        ) : (
                            <ul className="divide-y rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border">
                                {data.map((service) => {
                                    const date = formatLocalDate(format, service.localDate, "text");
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
                                                    {cancelled && <Badge variant="destructive">{t("cancelled")}</Badge>}
                                                    {pending && <Badge variant="warning">{t("timePending")}</Badge>}
                                                    {service.planStatus === "needsReview" && (
                                                        <Badge variant="warning">{t("planNeedsReview")}</Badge>
                                                    )}
                                                </div>
                                                <p className="text-sm text-muted-foreground">
                                                    {date} · {formatServiceHours(format, t, service)} ·{" "}
                                                    <span translate="no">{service.timeZone}</span>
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
                                                    <EditServiceDialog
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
                        <AddressPager pagination={pagination} startsAt="service-list" />
                    </section>
                </Slide>
            </section>
            <ServiceSeriesSection
                churchId={context.church.id}
                timeZone={context.church.timeZone}
                series={series}
                availableMinistries={availableMinistries}
                canManage={canManage}
            />
            <WelcomePhrase subject="services" />
        </>
    );
}

export default withMessages("(app)/[church]/services/page", ServicesPage);
