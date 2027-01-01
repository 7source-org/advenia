import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { UsageReport } from "@/components/assistant/usage-report";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { churchUsageReport, usagePeriod } from "@/features/assistant/usage-reports";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../../current-church";

export async function generateMetadata() {
    return { title: (await getTranslations("AssistantUsage"))("churchTitle") };
}

async function Page({
    params,
    searchParams,
}: {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:administer")) notFound();
    const t = await getTranslations("AssistantUsage");
    const { period, refused } = usagePeriod(await searchParams);
    const report = await churchUsageReport(context, period);
    return (
        <>
            <div className="max-w-5xl space-y-4">
                <h1 className="type-title">{t("churchTitle")}</h1>
                <p>{t("churchIntro")}</p>
                <Link href={`/${context.church.slug}/assistant`} prefetch={false} className="text-base underline">
                    {t("backToSettings")}
                </Link>
                <UsageReport report={report} refused={refused} path={`/api/v1/churches/${context.church.id}/assistant/usage`} />
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/assistant/usage/page", Page);
