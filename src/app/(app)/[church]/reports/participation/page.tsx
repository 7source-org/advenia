import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { type ParticipationReport, participationQuery } from "@/features/reports/schemas";
import { participationReport } from "@/features/reports/service";
import { withMessages } from "@/i18n/area-messages";
import { currentChurch } from "../../current-church";
import { ReportError } from "../report-error";
import { ReportFilters } from "../report-filters";
import { ReportHeader, ReportTotals } from "../report-header";
import { type SearchParams, generateForScreen, reportPath, reportSetup } from "../report-page";
import { ReportRegion, ReportSkeleton } from "../report-region";
import { ParticipationTable } from "./participation-table";

type ParticipationPageProps = { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Reports");
    return { title: `${t("kinds.participation.title")} · ${t("metaTitle")}` };
}

async function ParticipationBody({
    reportPromise,
    sort,
}: {
    reportPromise: Promise<{ report: ParticipationReport; error: null } | { report: null; error: string }>;
    sort: string;
}) {
    const [t, { report, error }] = await Promise.all([getTranslations("Reports"), reportPromise]);
    if (error !== null) return <ReportError message={error} />;
    return (
        <>
            <ReportTotals
                label={t("participation.totals")}
                items={(["served", "confirmedUpcoming", "pendingOrNoResponse", "declined"] as const).map((count) => ({
                    label: t(`participation.columns.${count}`),
                    value: report.totals[count],
                }))}
            />
            <ParticipationTable rows={report.rows} sort={sort} />
        </>
    );
}

/** Participation per Person: the same service as `GET /api/v1/churches/{id}/reports/participation` (the layout checks access). */
async function ParticipationPage({ params, searchParams }: ParticipationPageProps) {
    const context = await currentChurch((await params).church);
    const setup = reportSetup(context, await searchParams);
    // An address that is not a valid query (a hand-edited one) shows this month's Report and says so
    const parsed = participationQuery.safeParse(setup.params);
    const query = parsed.success ? parsed.data : participationQuery.parse(setup.defaults);
    // Independent reads run together; the Report streams below the filters
    const reportPromise = generateForScreen(() => participationReport(context, query));
    const [t, ministries] = await Promise.all([getTranslations("Reports"), setup.ministries]);
    const filters = { from: query.from, to: query.to, ministryId: query.ministryId, includeGuests: query.includeGuests };

    return (
        <>
            <ReportHeader path={reportPath(context, "participation", query)} kind="participation" />
            <ReportFilters presets={setup.presets} ministries={ministries} filters={filters} invalidAddress={!parsed.success} />
            <ReportRegion label={t("kinds.participation.title")}>
                <Suspense fallback={<ReportSkeleton />}>
                    <ParticipationBody reportPromise={reportPromise} sort={query.sort} />
                </Suspense>
            </ReportRegion>
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/reports/participation/page", ParticipationPage);
