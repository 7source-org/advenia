import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { getAI, guidesStatus, knowledgeIndexStatus } from "@/features/assistant/service";
import { withMessages } from "@/i18n/area-messages";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { AISettings } from "./settings";
import { GuidesCard } from "./guides";
export async function generateMetadata() {
    return { title: (await getTranslations("AI"))("title") };
}
async function Page() {
    const actor = await requireActor();
    if (!can(actor, "instance:manage-ai")) notFound();
    const [ai, guides, index] = await Promise.all([getAI(actor), guidesStatus(actor), knowledgeIndexStatus(actor)]);
    const { enabled, primary, localOnly, hosted, custom, routes, safeguards, usage, retention, knowledgeQuota, models } = ai;
    const settings = { enabled, primary, localOnly, hosted, custom, routes, safeguards, usage, retention, knowledgeQuota, models };
    return (
        <>
            <AISettings initial={{ ...settings, updatedAt: ai.updatedAt.toISOString() }} index={index} />
            <GuidesCard
                status={{
                    ...guides,
                    languages: guides.languages.map((language) => ({
                        ...language,
                        attemptedAt: language.attemptedAt?.toISOString() ?? null,
                        syncedAt: language.syncedAt?.toISOString() ?? null,
                    })),
                }}
            />
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/churches/ai/page", Page);
