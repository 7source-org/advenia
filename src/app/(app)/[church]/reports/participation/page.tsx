import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { participationQuery } from "@/features/reports/schemas";
import { participationReport } from "@/features/reports/service";
import { withMessages } from "@/i18n/area-messages";
import { currentChurch } from "../../current-church";
import { ReportFilters } from "../report-filters";
import { ReportError } from "../report-error";
import { ReportHeader, ReportTotals } from "../report-header";
import { type SearchParams, generateForScreen, reportPage, reportPath } from "../report-page";
import { ParticipationTable } from "./participation-table";

type ParticipationPageProps = { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Reports");
    return { title: `${t("kinds.participation.title")} · ${t("metaTitle")}` };
}

/** Participation per Person: the same service as `GET /api/v1/churches/{id}/reports/participation` (the layout checks access). */
async function ParticipationPage({ params, searchParams }: ParticipationPageProps) {
    const context = await currentChurch((await params).church);
    const t = await getTranslations("Reports");
    const page = await reportPage(context, await searchParams);
    // An address that is not a valid query (a hand-edited one) shows this month's Report
    const parsed = participationQuery.safeParse(page.params);
    const query = parsed.success ? parsed.data : participationQuery.parse(page.defaults);
    const { report, error } = await generateForScreen(() => participationReport(context, query));
    const filters = { from: query.from, to: query.to, ministryId: query.ministryId, includeGuests: query.includeGuests };

    return (
        <>
            <ReportHeader path={reportPath(context, "participation", query)} kind="participation" />
            <ReportFilters key={JSON.stringify(filters)} presets={page.presets} ministries={page.ministries} filters={filters} />
            {error !== null ? (
                <ReportError message={error} />
            ) : (
                <>
                    <ReportTotals
                        label={t("participation.totals")}
                        items={(["served", "confirmedUpcoming", "pendingOrNoResponse", "declined"] as const).map((count) => ({
                            label: t(`participation.columns.${count}`),
                            value: report.totals[count],
                        }))}
                    />
                    <ParticipationTable rows={report.rows} sort={query.sort} />
                </>
            )}
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/reports/participation/page", ParticipationPage);
