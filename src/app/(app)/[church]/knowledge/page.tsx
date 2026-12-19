import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Knowledge } from "@/components/assistant/knowledge";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { knowledgeEditor } from "@/features/assistant/service";
import { listMinistries } from "@/features/ministries/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { knowledgeLists } from "./sources";

export async function generateMetadata() {
    return { title: (await getTranslations("Knowledge"))("pageTitle") };
}

/** The Church's knowledge for a Person categories are delegated to: only those categories' sources. */
export default async function Page({
    params,
    searchParams,
}: {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const context = await currentChurch((await params).church);
    const editor = await knowledgeEditor(context).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 403) notFound();
        throw error;
    });
    const t = await getTranslations("Knowledge");
    const [lists, ministries] = await Promise.all([
        knowledgeLists(context, await searchParams),
        can(context, "church:ministries") ? listMinistries(context, { page: 1, pageSize: 100 }) : { data: [] },
    ]);
    return (
        <>
            <div className="space-y-4">
                <h1 className="type-title">{t("pageTitle")}</h1>
                <p>{t("delegatedIntro")}</p>
                <Knowledge
                    churchId={context.church.id}
                    administrator={editor.administrator}
                    modes={editor.modes}
                    {...lists}
                    ministries={ministries.data.map((ministry) => ({ id: ministry.id, name: ministry.name }))}
                />
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}
