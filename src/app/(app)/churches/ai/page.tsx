import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { getAI, guidesStatus } from "@/features/assistant/service";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { AISettings } from "./settings";
import { GuidesCard } from "./guides";
export async function generateMetadata() {
    return { title: (await getTranslations("AI"))("title") };
}
export default async function Page() {
    const actor = await requireActor();
    if (!can(actor, "instance:manage-ai")) notFound();
    const [settings, guides] = await Promise.all([getAI(actor), guidesStatus(actor)]);
    return (
        <>
            <AISettings initial={{ ...settings, updatedAt: settings.updatedAt.toISOString() }} />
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
