import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { REPORT_KINDS } from "@/features/reports/schemas";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { ReportsRail } from "./reports-rail";

type ReportsLayoutProps = { children: React.ReactNode; params: Promise<{ church: string }> };

/** The Reports of a Church: a side rail of the Reports (chips on a phone) beside the one open. */
export default async function ReportsLayout({ children, params }: ReportsLayoutProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:reports")) notFound();
    const t = await getTranslations("Reports");

    return (
        // Fills the window, so the Welcome phrase of a short Report reaches its bottom
        <div className="grid flex-1 grid-rows-[auto_1fr] gap-6 md:grid-cols-[15rem_minmax(0,1fr)] md:grid-rows-1">
            <div className="flex min-w-0 flex-col gap-3">
                <h1 className="type-title">{t("title")}</h1>
                <ReportsRail
                    slug={context.church.slug}
                    items={REPORT_KINDS.map((kind) => ({
                        kind,
                        title: t(`kinds.${kind}.title`),
                        description: t(`kinds.${kind}.description`),
                    }))}
                />
            </div>
            <div className="flex min-w-0 flex-col gap-6">{children}</div>
        </div>
    );
}
