import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { schedulesQuery } from "@/features/reports/schemas";
import { currentChurch } from "../../current-church";
import { ReportFilters } from "../report-filters";
import { ReportHeader } from "../report-header";
import { type SearchParams, reportPath, reportSetup } from "../report-page";
import { ReportRegion } from "../report-region";
import { SchedulesPreview } from "./schedules-preview";

type SchedulesReportPageProps = { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Reports");
    return { title: `${t("kinds.schedules.title")} · ${t("metaTitle")}` };
}

/**
 * Schedules per period, shown as its notice-board PDF: the browser asks `GET /api/v1/churches/{id}/reports/schedules`
 * for it, so the page itself generates no Report.
 */
export default async function SchedulesReportPage({ params, searchParams }: SchedulesReportPageProps) {
    const context = await currentChurch((await params).church);
    const t = await getTranslations("Reports");
    const setup = reportSetup(context, await searchParams);
    // An address that is not a valid query (a hand-edited one) shows this month's Report and says so
    const parsed = schedulesQuery.safeParse(setup.params);
    const query = parsed.success ? parsed.data : schedulesQuery.parse(setup.defaults);
    const ministries = await setup.ministries;
    const path = reportPath(context, "schedules", query);

    return (
        <>
            <ReportHeader path={path} kind="schedules" />
            <ReportFilters presets={setup.presets} ministries={ministries} filters={query} invalidAddress={!parsed.success} />
            <ReportRegion label={t("kinds.schedules.title")}>
                <SchedulesPreview key={path} path={path} />
            </ReportRegion>
            <WelcomePhrase subject="administration" />
        </>
    );
}
