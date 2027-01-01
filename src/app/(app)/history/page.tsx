import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { ReportDownload } from "@/components/report-download";
import { WelcomePhrase } from "@/components/welcome-phrase";
import type { AssignmentHistory } from "@/features/reports/schemas";
import { assignmentHistory } from "@/features/reports/service";
import { ApiError } from "@/lib/api/errors";
import { requireActor } from "@/lib/auth";
import { HistoryMonths } from "./history-months";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("History");
    return { title: t("metaTitle") };
}

const COUNTS = ["served", "confirmedUpcoming", "pending", "declined"] as const;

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
    const [t, tReports, format, { history, tooMany }] = await Promise.all([
        getTranslations("History"),
        getTranslations("Reports"),
        getFormatter(),
        loadHistory(),
    ]);

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="max-w-prose text-muted-foreground">{t("description")}</p>
                </div>
                <ReportDownload path="/api/v1/me/assignment-history" format="csv" fallbackName="assignment-history.csv" />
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
                                <dt className="text-sm text-muted-foreground">{t(`counts.${count}`)}</dt>
                                <dd className="text-2xl font-semibold tabular-nums">{format.number(history.counts[count])}</dd>
                            </div>
                        ))}
                    </dl>
                    {history.entries.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
                    <HistoryMonths entries={history.entries} />
                </>
            )}
            <WelcomePhrase subject="administration" />
        </>
    );
}
