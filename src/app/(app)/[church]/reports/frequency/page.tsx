import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { type FrequencyReport, frequencyQuery } from "@/features/reports/schemas";
import { frequencyReport } from "@/features/reports/service";
import { withMessages } from "@/i18n/area-messages";
import { currentChurch } from "../../current-church";
import { ReportError } from "../report-error";
import { ReportFilters } from "../report-filters";
import { ReportHeader, ReportTotals } from "../report-header";
import { type SearchParams, generateForScreen, reportPath, reportSetup } from "../report-page";
import { ReportRegion, ReportSkeleton } from "../report-region";
import { FrequencyTable } from "./frequency-table";

type FrequencyPageProps = { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Reports");
    return { title: `${t("kinds.frequency.title")} · ${t("metaTitle")}` };
}

async function FrequencyBody({
    reportPromise,
    sort,
}: {
    reportPromise: Promise<{ report: FrequencyReport; error: null } | { report: null; error: string }>;
    sort: string;
}) {
    const [t, format, { report, error }] = await Promise.all([getTranslations("Reports"), getFormatter(), reportPromise]);
    if (error !== null) return <ReportError message={error} />;
    return (
        <>
            <ReportTotals
                label={t("frequency.totals")}
                items={[
                    ...(["services", "filled", "vacant"] as const).map((figure) => ({
                        label: t(`frequency.columns.${figure}`),
                        value: report.totals[figure],
                    })),
                    {
                        label: t("frequency.columns.confirmationRate"),
                        value:
                            report.totals.confirmationRate === null
                                ? t("frequency.noRateMark")
                                : format.number(report.totals.confirmationRate, { style: "percent", maximumFractionDigits: 1 }),
                    },
                ]}
            />
            <FrequencyTable ministries={report.ministries} sort={sort} />
        </>
    );
}

/** Frequency per Ministry: the same service as `GET /api/v1/churches/{id}/reports/frequency` (the layout checks access). */
async function FrequencyPage({ params, searchParams }: FrequencyPageProps) {
    const context = await currentChurch((await params).church);
    const setup = reportSetup(context, await searchParams);
    // An address that is not a valid query (a hand-edited one) shows this month's Report and says so
    const parsed = frequencyQuery.safeParse(setup.params);
    const query = parsed.success ? parsed.data : frequencyQuery.parse(setup.defaults);
    // Independent reads run together; the Report streams below the filters
    const reportPromise = generateForScreen(() => frequencyReport(context, query));
    const [t, ministries] = await Promise.all([getTranslations("Reports"), setup.ministries]);
    const filters = { from: query.from, to: query.to, ministryId: query.ministryId, includeGuests: query.includeGuests };

    return (
        <>
            <ReportHeader path={reportPath(context, "frequency", query)} kind="frequency" />
            <ReportFilters presets={setup.presets} ministries={ministries} filters={filters} invalidAddress={!parsed.success} />
            <ReportRegion label={t("kinds.frequency.title")}>
                <Suspense fallback={<ReportSkeleton />}>
                    <FrequencyBody reportPromise={reportPromise} sort={query.sort} />
                </Suspense>
            </ReportRegion>
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/reports/frequency/page", FrequencyPage);
