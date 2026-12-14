import type { Metadata } from "next";
import type { DateTimeFormatOptions } from "next-intl";
import { getFormatter, getTimeZone, getTranslations } from "next-intl/server";
import { FileDownload } from "@/components/file-download";
import { Badge } from "@/components/ui/badge";
import { WelcomePhrase } from "@/components/welcome-phrase";
import type { AssignmentHistory, AssignmentHistoryEntry, AssignmentHistoryStatus } from "@/features/reports/schemas";
import { assignmentHistory } from "@/features/reports/service";
import { ApiError } from "@/lib/api/errors";
import { requireActor } from "@/lib/auth";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("History");
    return { title: t("metaTitle") };
}

const COUNTS = ["served", "confirmedUpcoming", "pending", "declined"] as const;

const statusVariant = (status: AssignmentHistoryStatus) =>
    status === "served" || status === "confirmedUpcoming" ? "default" : status === "pending" ? "outline" : "secondary";

/** The entries by month of their Service, newest first (the service's order). */
function byMonth(entries: AssignmentHistoryEntry[]) {
    const months = new Map<string, AssignmentHistoryEntry[]>();
    for (const entry of entries) {
        const month = entry.service.localDate.slice(0, 7);
        months.set(month, [...(months.get(month) ?? []), entry]);
    }
    return [...months.entries()];
}

/** The person's history, or the refusal of a request too many in a minute. */
async function loadHistory(): Promise<{ history: AssignmentHistory; tooMany: false } | { history: null; tooMany: true }> {
    try {
        return { history: await assignmentHistory(await requireActor()), tooMany: false };
    } catch (error) {
        if (error instanceof ApiError && error.status === 429) return { history: null, tooMany: true };
        throw error;
    }
}

/** My history: the same service as `GET /api/v1/me/assignment-history`, one timeline across every Church. */
export default async function HistoryPage() {
    const t = await getTranslations("History");
    const tReports = await getTranslations("Reports");
    const tPositions = await getTranslations("Positions");
    const format = await getFormatter();
    const { history, tooMany } = await loadHistory();
    const ownTimeZone = await getTimeZone();
    /** When a Service is, in its own time zone, named when it is not the person's */
    const whenOf = ({ service }: AssignmentHistoryEntry) => {
        const when = t("when", {
            date: date(service.localDate, { weekday: "long", day: "numeric", month: "long" }),
            hours: service.endsNextDay
                ? t("overnightHours", { start: service.startTime, end: service.endTime })
                : t("hours", { start: service.startTime, end: service.endTime }),
        });
        return service.timeZone === ownTimeZone ? when : t("inTimeZone", { when, timeZone: service.timeZone });
    };
    const date = (localDate: string, options: DateTimeFormatOptions) =>
        format.dateTime(new Date(`${localDate}T00:00:00Z`), { ...options, timeZone: "UTC" });

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="max-w-prose text-muted-foreground">{t("description")}</p>
                </div>
                <FileDownload path="/api/v1/me/assignment-history" format="csv" fallbackName="assignment-history.csv" />
            </div>
            {tooMany || !history ? (
                <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                    {tReports("download.tooMany")}
                </p>
            ) : (
                <>
                    <dl aria-label={t("counts.label")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {COUNTS.map((count) => (
                            <div key={count} className="flex flex-col gap-1 rounded-xl border bg-card p-3">
                                <dt className="text-xs text-muted-foreground">{t(`counts.${count}`)}</dt>
                                <dd className="text-2xl font-semibold tabular-nums">{history.counts[count]}</dd>
                            </div>
                        ))}
                    </dl>
                    {history.entries.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
                    {byMonth(history.entries).map(([month, entries]) => (
                        <section key={month} aria-labelledby={`month-${month}`} className="flex flex-col gap-2">
                            <h2 id={`month-${month}`} className="text-lg font-semibold capitalize">
                                {date(`${month}-01`, { month: "long", year: "numeric" })}
                            </h2>
                            <ol className="flex flex-col gap-2">
                                {entries.map((entry) => (
                                    <li
                                        key={entry.id}
                                        className="flex flex-wrap items-start justify-between gap-2 rounded-lg border bg-card p-3 text-sm">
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
                    ))}
                </>
            )}
            <WelcomePhrase subject="administration" />
        </>
    );
}
