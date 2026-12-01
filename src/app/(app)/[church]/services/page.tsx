import { Temporal } from "@js-temporal/polyfill";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { listServicesQuery } from "@/features/services/schemas";
import { listServices } from "@/features/services/service";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { CreateServiceDialog } from "./create-service-dialog";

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
    const query = listServicesQuery.catch(listServicesQuery.parse({})).parse(await searchParams);
    const [{ month, data, days, pagination }, t, format] = await Promise.all([
        listServices(context, query),
        getTranslations("Services"),
        getFormatter(),
    ]);
    const href = `/${context.church.slug}/services`;
    const pageHref = (page: number) => `${href}?month=${month}&page=${page}`;
    const firstDay = Temporal.PlainDate.from(`${month}-01`);
    const calendarStart = firstDay.subtract({ days: firstDay.dayOfWeek - 1 });
    const weekCount = Math.ceil((firstDay.dayOfWeek - 1 + firstDay.daysInMonth) / 7);
    const monthTitle = format.dateTime(civilDate(firstDay), { month: "long", year: "numeric", timeZone: "UTC" });
    const counts = new Map(days.map(({ localDate, count }) => [localDate, count]));
    const previousMonth = firstDay.subtract({ months: 1 }).toPlainYearMonth();
    const nextMonth = firstDay.add({ months: 1 }).toPlainYearMonth();

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <h1 className="type-title">{t("title")}</h1>
                {can(context, "church:manage-services") && (
                    <CreateServiceDialog churchId={context.church.id} href={href} month={month} timeZone={context.church.timeZone} />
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
                                        const count = counts.get(date.toString());
                                        return (
                                            <td key={day} className="h-14 align-top p-1">
                                                {date.month === firstDay.month && (
                                                    <>
                                                        <time dateTime={date.toString()}>{format.number(date.day)}</time>
                                                        {count && (
                                                            <span className="mx-auto block w-fit rounded-full bg-secondary px-2 font-medium text-secondary-foreground">
                                                                <span aria-hidden>{format.number(count)}</span>
                                                                <span className="sr-only">{t("dayCount", { count })}</span>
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
                            const date = format.dateTime(service.startsAt, { dateStyle: "long", timeZone: service.timeZone });
                            const hours = (instant: Date) => format.dateTime(instant, { timeStyle: "short", timeZone: service.timeZone });
                            return (
                                <li key={service.id} className="space-y-1 p-4">
                                    <h3 className="font-semibold">{service.name}</h3>
                                    <p className="text-sm text-muted-foreground">
                                        {date} ·{" "}
                                        {t(service.endsNextDay ? "overnightHours" : "hours", {
                                            start: hours(service.startsAt),
                                            end: hours(service.endsAt),
                                        })}{" "}
                                        · {service.timeZone}
                                    </p>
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
        </>
    );
}
