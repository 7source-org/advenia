import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { formatLocalDate } from "@/components/format-local-date";
import { AddressPager } from "@/components/pager";
import { Slide } from "@/components/slide";
import { Badge } from "@/components/ui/badge";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listSchedulesQuery } from "@/features/schedules/schemas";
import { listSchedules } from "@/features/schedules/service";
import { opensUnifiedSchedule } from "@/features/schedules/unified-access";
import { churchToday } from "@/features/services/local-time";
import { withMessages } from "@/i18n/area-messages";
import { ApiError } from "@/lib/api/errors";
import { pageOrLast } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { MonthNavigation } from "../month-navigation";
import { formatServiceHours } from "../services/format-service-hours";
import { MonthAutoFillDialog } from "./auto-fill-dialog";
import { MinistryFilter } from "./ministry-filter";
import { monthOrigin } from "./month-origin";
import { NoticeBoardDialog } from "./notice-board-dialog";
import { PublishMonthDialog } from "./publish-month-dialog";

export async function generateMetadata() {
    const t = await getTranslations("Schedules");
    return { title: t("title") };
}

type Props = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function SchedulesPage({ params, searchParams }: Props) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:schedules")) notFound();
    const search = await searchParams;
    // An address with another mistake falls back to this month; one that names a Ministry never shows them all instead
    if (!listSchedulesQuery.shape.ministryId.safeParse(search.ministryId || undefined).success) notFound();
    const query = listSchedulesQuery.catch(listSchedulesQuery.parse({})).parse({ ...search, ministryId: search.ministryId || undefined });
    const [{ month, data, pagination, ministries }, t, services, format] = await Promise.all([
        pageOrLast((asked) => listSchedules(context, asked), query).catch((error: unknown) => {
            if (error instanceof ApiError && [403, 404].includes(error.status)) notFound();
            throw error;
        }),
        getTranslations("Schedules"),
        getTranslations("Services"),
        getFormatter(),
    ]);
    const href = `/${context.church.slug}/schedules`;
    const manageable = ministries.filter(({ canManage }) => canManage);
    const origin = monthOrigin(query, month);

    return (
        <>
            <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <h1 className="type-title">{t("title")}</h1>
                    {manageable.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                            {can(context, "church:print-schedules") && (
                                <NoticeBoardDialog
                                    key={`${month}:${query.ministryId}`}
                                    churchId={context.church.id}
                                    month={month}
                                    ministries={manageable}
                                    selectedMinistryId={query.ministryId}
                                    wholeMonth={can(context, "church:print-month-schedules")}
                                />
                            )}
                            <MonthAutoFillDialog
                                key={`${month}:${query.ministryId ?? ""}`}
                                churchId={context.church.id}
                                month={month}
                                ministries={manageable}
                                selectedMinistryId={query.ministryId}
                            />
                            <PublishMonthDialog
                                churchId={context.church.id}
                                month={month}
                                ministries={manageable}
                                selectedMinistryId={query.ministryId}
                            />
                        </div>
                    )}
                </div>
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <MonthNavigation
                        month={month}
                        currentMonth={churchToday(context).toPlainYearMonth().toString()}
                        titleId="schedule-month"
                        baseHref={href}
                        params={query.ministryId ? { ministryId: query.ministryId } : undefined}
                    />
                    {ministries.length > 0 && (
                        <MinistryFilter
                            month={month}
                            selected={query.ministryId}
                            ministries={ministries.map(({ ministryId, name }) => ({ ministryId, name }))}
                        />
                    )}
                </div>
                <Slide group="schedules" id={month} className="space-y-4">
                    {data.length ? (
                        <ul className="divide-y rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border">
                            {data.map(({ service, ministries }) => (
                                <li key={service.id} className="space-y-2 p-4">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="min-w-0 font-semibold">
                                            {opensUnifiedSchedule(
                                                context,
                                                ministries.some(({ status }) => status === "published"),
                                            ) ? (
                                                <Link
                                                    href={`${href}/${service.id}?${origin}`}
                                                    prefetch={false}
                                                    className="inline-block py-0.5 underline underline-offset-4">
                                                    {service.name}
                                                </Link>
                                            ) : (
                                                service.name
                                            )}
                                        </h3>
                                        {service.status === "cancelled" && <Badge variant="destructive">{services("cancelled")}</Badge>}
                                        {service.timeStatus === "pending" && <Badge variant="warning">{services("timePending")}</Badge>}
                                    </div>
                                    <p className="text-sm text-muted-foreground">
                                        {formatLocalDate(format, service.localDate, "text")}
                                        {" · "}
                                        {formatServiceHours(format, services, service)}
                                    </p>
                                    <ul className="divide-y">
                                        {ministries.map(({ ministryId, name, status, conflictCount }) => (
                                            <li key={ministryId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                                <Link
                                                    href={`${href}/${service.id}/${ministryId}?${origin}`}
                                                    prefetch={false}
                                                    className="min-w-0 font-medium underline underline-offset-4">
                                                    {name}
                                                </Link>
                                                <div className="flex flex-wrap items-center gap-2">
                                                    {conflictCount !== undefined && conflictCount > 0 && (
                                                        <Badge variant="destructive">{t("conflictCount", { count: conflictCount })}</Badge>
                                                    )}
                                                    <Badge variant={status === "published" ? "success" : "outline"}>{t(status)}</Badge>
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-muted-foreground">{t("empty")}</p>
                    )}
                    <AddressPager pagination={pagination} />
                </Slide>
            </section>
            <WelcomePhrase subject="schedules" />
        </>
    );
}

export default withMessages("(app)/[church]/schedules/page", SchedulesPage);
