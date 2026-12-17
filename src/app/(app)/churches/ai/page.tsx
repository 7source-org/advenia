import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { getAI } from "@/features/assistant/service";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { AISettings } from "./settings";
export async function generateMetadata() {
    return { title: (await getTranslations("AI"))("title") };
}
export default async function Page() {
    const actor = await requireActor();
    if (!can(actor, "instance:manage-ai")) notFound();
    const settings = await getAI(actor);
    return (
        <>
            <AISettings initial={{ ...settings, updatedAt: settings.updatedAt.toISOString() }} />
            <WelcomePhrase subject="administration" />
        </>
    );
}
