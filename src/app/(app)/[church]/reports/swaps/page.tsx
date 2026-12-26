import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { type SwapHistoryQuery, type SwapHistoryReport, swapHistoryQuery } from "@/features/reports/schemas";
import { swapHistoryReport } from "@/features/reports/service";
import { withMessages } from "@/i18n/area-messages";
import { currentChurch } from "../../current-church";
import { ReportError } from "../report-error";
import { ReportHeader } from "../report-header";
import { type SearchParams, generateForScreen, reportPath, reportSetup } from "../report-page";
import { ReportRegion, ReportSkeleton } from "../report-region";
import { SwapHistoryFilters } from "./swap-history-filters";
import { SwapHistoryTable } from "./swap-history-table";

type SwapHistoryPageProps = { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Reports");
    return { title: `${t("kinds.swaps.title")} · ${t("metaTitle")}` };
}

async function SwapHistoryBody({
    reportPromise,
    sort,
    timeZone,
}: {
    reportPromise: Promise<{ report: SwapHistoryReport; error: null } | { report: null; error: string }>;
    sort: SwapHistoryQuery["sort"];
    timeZone: string;
}) {
    const { report, error } = await reportPromise;
    if (error !== null) return <ReportError message={error} />;
    return <SwapHistoryTable rows={report.rows} sort={sort} timeZone={timeZone} />;
}

/** Swap history: the same service as `GET /api/v1/churches/{id}/reports/swaps` (no totals). */
async function SwapHistoryPage({ params, searchParams }: SwapHistoryPageProps) {
    const context = await currentChurch((await params).church);
    const setup = reportSetup(context, await searchParams);
    // An address that is not a valid query (a hand-edited one) shows this month's Report and says so
    const parsed = swapHistoryQuery.safeParse(setup.params);
    const query = parsed.success ? parsed.data : swapHistoryQuery.parse(setup.defaults);
    // Independent reads run together; the Report streams below the filters
    const reportPromise = generateForScreen(() => swapHistoryReport(context, query));
    const [t, ministries] = await Promise.all([getTranslations("Reports"), setup.ministries]);
    const filters = {
        from: query.from,
        to: query.to,
        ministryId: query.ministryId,
        includeGuests: query.includeGuests,
        choices: { outcome: query.outcome, kind: query.kind },
    };

    return (
        <>
            <ReportHeader path={reportPath(context, "swaps", query)} kind="swaps" />
            <SwapHistoryFilters presets={setup.presets} ministries={ministries} filters={filters} invalidAddress={!parsed.success} />
            <ReportRegion label={t("kinds.swaps.title")}>
                <Suspense fallback={<ReportSkeleton />}>
                    <SwapHistoryBody reportPromise={reportPromise} sort={query.sort} timeZone={context.church.timeZone} />
                </Suspense>
            </ReportRegion>
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/reports/swaps/page", SwapHistoryPage);
