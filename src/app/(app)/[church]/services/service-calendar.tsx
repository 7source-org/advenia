import { Temporal } from "@js-temporal/polyfill";
import { CircleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { formatLocalDate } from "@/components/format-local-date";
import type { ServiceMonth } from "@/features/services/schemas";

const civilDate = (value: Temporal.PlainDate) => new Date(`${value}T00:00:00Z`);

type ServiceCalendarProps = {
    month: string;
    days: ServiceMonth["days"];
    /** The id of the month's title, which names the table */
    titleId: string;
};

/**
 * How many Services each day of the month has. Weeks start on Sunday in every language, as in the calendars people know. That is only
 * this view: a series has one Service per Monday-to-Sunday week, so its Sunday Service is one row below that week's Sabbath.
 */
export function ServiceCalendar({ month, days, titleId }: ServiceCalendarProps) {
    const t = useTranslations("Services");
    const format = useFormatter();
    const firstDay = Temporal.PlainDate.from(`${month}-01`);
    // Temporal counts the days of a week from 1, Monday, to 7, Sunday
    const daysBefore = firstDay.dayOfWeek % 7;
    const calendarStart = firstDay.subtract({ days: daysBefore });
    const weekCount = Math.ceil((daysBefore + firstDay.daysInMonth) / 7);
    const daysByDate = new Map(days.map((day) => [day.localDate, day]));
    const pendingHours = ({ pendingStartCount, pendingEndCount }: (typeof days)[number]) =>
        [
            pendingStartCount ? t("dayPendingStart", { count: pendingStartCount }) : null,
            pendingEndCount ? t("dayPendingEnd", { count: pendingEndCount }) : null,
        ]
            .filter(Boolean)
            .join(" · ");
    const pendingDays = days.filter((day) => day.pendingStartCount + day.pendingEndCount > 0);

    return (
        <div className="space-y-2">
            <div className="overflow-hidden rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border">
                <table aria-labelledby={titleId} className="w-full table-fixed text-center text-base tabular-nums">
                    <thead className="text-sm text-muted-foreground">
                        <tr>
                            {Array.from({ length: 7 }, (_, day) => (
                                <th key={day} scope="col" className="p-2 font-semibold">
                                    {format.dateTime(civilDate(calendarStart.add({ days: day })), { weekday: "short", timeZone: "UTC" })}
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
                                    const pending = summary && pendingHours(summary);
                                    return (
                                        <td key={day} className="h-16 align-top p-1">
                                            {date.month === firstDay.month && (
                                                <>
                                                    <time dateTime={date.toString()}>{format.number(date.day)}</time>
                                                    {summary && (
                                                        <span className="mx-auto flex w-fit items-center gap-1 rounded-full bg-secondary px-2 font-medium text-secondary-foreground">
                                                            <span aria-hidden>{format.number(summary.count)}</span>
                                                            <span className="sr-only">{t("dayCount", { count: summary.count })}</span>
                                                            {pending && (
                                                                <>
                                                                    <CircleAlertIcon className="size-3.5" aria-hidden />
                                                                    <span className="sr-only">{pending}</span>
                                                                </>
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
            {pendingDays.length > 0 && (
                <ul aria-label={t("pendingDays")} className="space-y-1 text-sm text-muted-foreground">
                    {pendingDays.map((day) => (
                        <li key={day.localDate} className="flex items-start gap-2">
                            <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                            <span>
                                {formatLocalDate(format, day.localDate, "text")} · {pendingHours(day)}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
