import { Temporal } from "@js-temporal/polyfill";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listSchedulesQuery } from "@/features/schedules/schemas";
import { listSchedules } from "@/features/schedules/service";
import { opensUnifiedSchedule } from "@/features/schedules/unified-access";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { formatServiceHours } from "../services/format-service-hours";
import { MonthAutoFillDialog } from "./auto-fill-dialog";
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

export default async function SchedulesPage({ params, searchParams }: Props) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:schedules")) notFound();
    const search = await searchParams;
    // An address with another mistake falls back to this month; one that names a Ministry never shows them all instead
    if (!listSchedulesQuery.shape.ministryId.safeParse(search.ministryId || undefined).success) notFound();
    const query = listSchedulesQuery.catch(listSchedulesQuery.parse({})).parse({ ...search, ministryId: search.ministryId || undefined });
    const [{ month, data, pagination, ministries }, t, services, format] = await Promise.all([
        listSchedules(context, query).catch((error: unknown) => {
            if (error instanceof ApiError && [403, 404].includes(error.status)) notFound();
            throw error;
        }),
        getTranslations("Schedules"),
        getTranslations("Services"),
        getFormatter(),
    ]);
    const href = `/${context.church.slug}/schedules`;
    const link = (month: string, page = 1) =>
        `${href}?${new URLSearchParams({ month, page: String(page), ...(query.ministryId && { ministryId: query.ministryId }) })}`;
    const current = Temporal.PlainYearMonth.from(month);
    const previous = current.subtract({ months: 1 });
    const next = current.add({ months: 1 });
    const date = (localDate: string) => new Date(`${localDate}T00:00:00Z`);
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
                    <div className="flex items-center gap-3">
                        {previous.year > 0 && (
                            <Link
                                href={link(previous.toString())}
                                prefetch={false}
                                aria-label={services("previousMonth")}
                                className={buttonVariants({ size: "icon", variant: "outline" })}>
                                <ChevronLeftIcon />
                            </Link>
                        )}
                        <h2 className="text-lg font-semibold">
                            {format.dateTime(date(`${month}-01`), { month: "long", year: "numeric", timeZone: "UTC" })}
                        </h2>
                        {next.year <= 9999 && (
                            <Link
                                href={link(next.toString())}
                                prefetch={false}
                                aria-label={services("nextMonth")}
                                className={buttonVariants({ size: "icon", variant: "outline" })}>
                                <ChevronRightIcon />
                            </Link>
                        )}
                    </div>
                    {ministries.length > 0 && (
                        <form action={href} className="flex items-end gap-2">
                            <input type="hidden" name="month" value={month} />
                            <Field>
                                <FieldLabel htmlFor="schedule-ministry">{t("ministry")}</FieldLabel>
                                <select
                                    id="schedule-ministry"
                                    name="ministryId"
                                    defaultValue={query.ministryId ?? ""}
                                    className="h-9 rounded-md border bg-background px-2 text-sm">
                                    <option value="">{t("allMinistries")}</option>
                                    {ministries.map(({ ministryId, name }) => (
                                        <option key={ministryId} value={ministryId}>
                                            {name}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                            <Button type="submit" variant="outline">
                                {t("filter")}
                            </Button>
                        </form>
                    )}
                </div>
                {data.length ? (
                    <ul className="divide-y rounded-lg border">
                        {data.map(({ service, ministries }) => (
                            <li key={service.id} className="space-y-2 p-4">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="font-semibold">
                                        {opensUnifiedSchedule(
                                            context,
                                            ministries.some(({ status }) => status === "published"),
                                        ) ? (
                                            <Link
                                                href={`${href}/${service.id}?${origin}`}
                                                prefetch={false}
                                                className="underline underline-offset-4">
                                                {service.name}
                                            </Link>
                                        ) : (
                                            service.name
                                        )}
                                    </h3>
                                    {service.status === "cancelled" && <Badge variant="outline">{services("cancelled")}</Badge>}
                                    {service.timeStatus === "pending" && <Badge variant="outline">{services("timePending")}</Badge>}
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {format.dateTime(date(service.localDate), { dateStyle: "long", timeZone: "UTC" })}
                                    {" · "}
                                    {formatServiceHours(format, services, service)}
                                </p>
                                <ul className="divide-y">
                                    {ministries.map(({ ministryId, name, status, conflictCount }) => (
                                        <li key={ministryId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                            <Link
                                                href={`${href}/${service.id}/${ministryId}?${origin}`}
                                                prefetch={false}
                                                className="font-medium underline underline-offset-4">
                                                {name}
                                            </Link>
                                            <div className="flex flex-wrap items-center gap-2">
                                                {conflictCount !== undefined && conflictCount > 0 && (
                                                    <Badge variant="destructive">{t("conflictCount", { count: conflictCount })}</Badge>
                                                )}
                                                <Badge variant="secondary">{t(status)}</Badge>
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
                {(query.page > 1 || query.page * query.pageSize < pagination.total) && (
                    <nav className="flex gap-2" aria-label={t("pagination")}>
                        {query.page > 1 && (
                            <Link href={link(month, query.page - 1)} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                                {t("previousPage")}
                            </Link>
                        )}
                        {query.page * query.pageSize < pagination.total && (
                            <Link href={link(month, query.page + 1)} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                                {t("nextPage")}
                            </Link>
                        )}
                    </nav>
                )}
            </section>
            <WelcomePhrase subject="schedules" />
        </>
    );
}
