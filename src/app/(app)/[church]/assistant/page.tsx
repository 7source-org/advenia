import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ChurchSafeguards, IdentityForm } from "@/components/assistant-settings";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { getChurchAssistant } from "@/features/assistant/service";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";

export async function generateMetadata() {
    return { title: (await getTranslations("Assistant"))("churchTitle") };
}
export default async function Page({ params }: { params: Promise<{ church: string }> }) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:administer")) notFound();
    const t = await getTranslations("Assistant");
    const { updatedAt, instanceEnabled, instanceSafeguards, ...initial } = await getChurchAssistant(context);
    return (
        <>
            <div className="space-y-4">
                <h1 className="type-title">{t("churchTitle")}</h1>
                <p>{t("rules")}</p>
                <IdentityForm
                    key={+updatedAt}
                    churchId={context.church.id}
                    initial={initial}
                    version={updatedAt.toISOString()}
                    instanceEnabled={instanceEnabled}
                />
                <ChurchSafeguards
                    key={"safeguards" + +updatedAt}
                    churchId={context.church.id}
                    values={initial.safeguards}
                    instance={instanceSafeguards}
                    version={updatedAt.toISOString()}
                />
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}
