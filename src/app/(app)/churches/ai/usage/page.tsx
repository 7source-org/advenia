import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { UsageReport } from "@/components/assistant/usage-report";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { instanceUsageReport, usagePeriod } from "@/features/assistant/usage-reports";
import { withMessages } from "@/i18n/area-messages";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";

export async function generateMetadata() {
    return { title: (await getTranslations("AssistantUsage"))("instanceTitle") };
}

async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const actor = await requireActor();
    if (!can(actor, "instance:manage-ai")) notFound();
    const t = await getTranslations("AssistantUsage");
    const { period, refused } = usagePeriod(await searchParams);
    const report = await instanceUsageReport(actor, period);
    return (
        <>
            <div className="max-w-5xl space-y-4">
                <h1 className="type-title">{t("instanceTitle")}</h1>
                <p>{t("instanceIntro")}</p>
                <Link href="/churches/ai" className="text-base underline">
                    {t("backToSettings")}
                </Link>
                <UsageReport report={report} refused={refused} path="/api/v1/instance/ai/usage" />
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/churches/ai/usage/page", Page);
