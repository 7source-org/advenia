import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { frequencyQuery } from "@/features/reports/schemas";
import { frequencyReport } from "@/features/reports/service";
import { withMessages } from "@/i18n/area-messages";
import { currentChurch } from "../../current-church";
import { ReportFilters } from "../report-filters";
import { ReportError } from "../report-error";
import { ReportHeader, ReportTotals } from "../report-header";
import { type SearchParams, generateForScreen, reportPage, reportPath } from "../report-page";
import { FrequencyTable } from "./frequency-table";

type FrequencyPageProps = { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Reports");
    return { title: `${t("kinds.frequency.title")} · ${t("metaTitle")}` };
}

/** Frequency per Ministry: the same service as `GET /api/v1/churches/{id}/reports/frequency` (the layout checks access). */
async function FrequencyPage({ params, searchParams }: FrequencyPageProps) {
    const context = await currentChurch((await params).church);
    const t = await getTranslations("Reports");
    const format = await getFormatter();
    const page = await reportPage(context, await searchParams);
    // An address that is not a valid query (a hand-edited one) shows this month's Report
    const parsed = frequencyQuery.safeParse(page.params);
    const query = parsed.success ? parsed.data : frequencyQuery.parse(page.defaults);
    const { report, error } = await generateForScreen(() => frequencyReport(context, query));
    const filters = { from: query.from, to: query.to, ministryId: query.ministryId, includeGuests: query.includeGuests };

    return (
        <>
            <ReportHeader path={reportPath(context, "frequency", query)} kind="frequency" />
            <ReportFilters key={JSON.stringify(filters)} presets={page.presets} ministries={page.ministries} filters={filters} />
            {error !== null ? (
                <ReportError message={error} />
            ) : (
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
                    <FrequencyTable ministries={report.ministries} sort={query.sort} />
                </>
            )}
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/reports/frequency/page", FrequencyPage);
