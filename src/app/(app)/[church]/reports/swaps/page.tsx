import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { swapHistoryQuery } from "@/features/reports/schemas";
import { swapHistoryReport } from "@/features/reports/service";
import { withMessages } from "@/i18n/area-messages";
import { currentChurch } from "../../current-church";
import { ReportError } from "../report-error";
import { ReportHeader } from "../report-header";
import { type SearchParams, generateForScreen, reportPage, reportPath } from "../report-page";
import { SwapHistoryFilters } from "./swap-history-filters";
import { SwapHistoryTable } from "./swap-history-table";

type SwapHistoryPageProps = { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Reports");
    return { title: `${t("kinds.swaps.title")} · ${t("metaTitle")}` };
}

/** Swap history: the same service as `GET /api/v1/churches/{id}/reports/swaps` (no totals). */
async function SwapHistoryPage({ params, searchParams }: SwapHistoryPageProps) {
    const context = await currentChurch((await params).church);
    const page = await reportPage(context, await searchParams);
    // An address that is not a valid query (a hand-edited one) shows this month's Report
    const parsed = swapHistoryQuery.safeParse(page.params);
    const query = parsed.success ? parsed.data : swapHistoryQuery.parse(page.defaults);
    const { report, error } = await generateForScreen(() => swapHistoryReport(context, query));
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
            <SwapHistoryFilters key={JSON.stringify(filters)} presets={page.presets} ministries={page.ministries} filters={filters} />
            {error !== null ? (
                <ReportError message={error} />
            ) : (
                <SwapHistoryTable rows={report.rows} sort={query.sort} timeZone={context.church.timeZone} />
            )}
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/reports/swaps/page", SwapHistoryPage);
