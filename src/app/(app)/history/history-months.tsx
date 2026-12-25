import { useFormatter, useLocale, useTimeZone, useTranslations } from "next-intl";
import { formatLocalDate } from "@/components/format-local-date";
import { formatServiceHours } from "@/components/format-service-hours";
import { Badge } from "@/components/ui/badge";
import type { AssignmentHistoryEntry, AssignmentHistoryStatus } from "@/features/reports/schemas";
import { fullMonth } from "@/i18n/full-date";

const statusVariant = (status: AssignmentHistoryStatus) =>
    status === "served" || status === "confirmedUpcoming" ? "default" : status === "pending" ? "outline" : "secondary";

/** About how tall a month is, in pixels, until the browser lays it out: its title, and three lines for each Assignment. */
const estimatedHeight = (entries: number) => 28 + entries * 100;

/** The entries by month of their Service, newest first (the service's order). */
function byMonth(entries: AssignmentHistoryEntry[]) {
    const months = new Map<string, AssignmentHistoryEntry[]>();
    for (const entry of entries) {
        const month = entry.service.localDate.slice(0, 7);
        const others = months.get(month);
        if (others) others.push(entry);
        else months.set(month, [entry]);
    }
    return [...months.entries()];
}

/**
 * Every Assignment of the person, month by month. All are in the page, so searching in it finds them, but the browser lays a
 * month out only as it comes near.
 */
export function HistoryMonths({ entries }: { entries: AssignmentHistoryEntry[] }) {
    const t = useTranslations("History");
    const tReports = useTranslations("Reports");
    const tPositions = useTranslations("Positions");
    const tServices = useTranslations("Services");
    const format = useFormatter();
    const locale = useLocale();
    const ownTimeZone = useTimeZone();
    /** When a Service is, in its own time zone, named when it is not the person's */
    const whenOf = ({ service }: AssignmentHistoryEntry) => {
        const when = t("when", {
            date: formatLocalDate(format, service.localDate, "text", { weekday: "long", year: undefined }),
            hours: formatServiceHours(format, tServices, service),
        });
        return service.timeZone === ownTimeZone ? when : t("inTimeZone", { when, timeZone: service.timeZone });
    };

    return byMonth(entries).map(([month, entries]) => (
        <section
            key={month}
            aria-labelledby={`month-${month}`}
            className="flex flex-col gap-2 [content-visibility:auto]"
            style={{ containIntrinsicBlockSize: `auto ${estimatedHeight(entries.length)}px` }}>
            <h2 id={`month-${month}`} className="text-lg font-semibold">
                {fullMonth(format, locale, month)}
            </h2>
            <ol className="flex flex-col gap-2">
                {entries.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border bg-card p-3 text-sm">
                        <div className="flex min-w-0 flex-col gap-0.5">
                            <span className="font-medium">{entry.service.name}</span>
                            <span className="text-muted-foreground">{whenOf(entry)}</span>
                            <span className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                                {t("where", {
                                    church: entry.church.name,
                                    ministry: entry.ministry.deleted
                                        ? tReports("deletedMinistry", { name: entry.ministry.name })
                                        : entry.ministry.name,
                                    position: entry.positionName ?? tPositions("implicit"),
                                })}
                                {entry.church.deactivated && <Badge variant="secondary">{t("deactivated")}</Badge>}
                            </span>
                        </div>
                        <Badge variant={statusVariant(entry.status)}>{t(`status.${entry.status}`)}</Badge>
                    </li>
                ))}
            </ol>
        </section>
    ));
}
