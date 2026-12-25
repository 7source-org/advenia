import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AdministratorKnowledge } from "@/components/assistant/administrator-knowledge-split";
import { EditorKnowledge } from "@/components/assistant/editor-knowledge";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { knowledgeEditor } from "@/features/assistant/service";
import type { ChurchContext } from "@/features/churches/service";
import { listMinistries } from "@/features/ministries/service";
import { withMessages } from "@/i18n/area-messages";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { ChurchKnowledge } from "./church-knowledge";
import { categoryChoices, type SearchParams, sourcesPage } from "./sources";

export async function generateMetadata() {
    return { title: (await getTranslations("Knowledge"))("pageTitle") };
}

async function ministryChoices(context: ChurchContext) {
    if (!can(context, "church:ministries")) return [];
    return (await listMinistries(context, { page: 1, pageSize: 100 })).data.map(({ id, name }) => ({ id, name }));
}

/**
 * The Church's knowledge for a Person categories are delegated to: only those categories' sources. A Church administrator
 * who comes here has the same screen as in the Church assistant.
 */
async function Page({ params, searchParams }: { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> }) {
    const context = await currentChurch((await params).church);
    const editor = await knowledgeEditor(context).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 403) notFound();
        throw error;
    });
    const t = await getTranslations("Knowledge");
    return (
        <>
            <div className="space-y-4">
                <h1 className="type-title">{t("pageTitle")}</h1>
                {editor.administrator ? (
                    <ChurchKnowledge
                        context={context}
                        searchParams={searchParams}
                        ministries={ministryChoices(context)}
                        Screen={AdministratorKnowledge}
                    />
                ) : (
                    <>
                        <p>{t("delegatedIntro")}</p>
                        <DelegatedKnowledge context={context} searchParams={searchParams} editor={editor} />
                    </>
                )}
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}

async function DelegatedKnowledge({
    context,
    searchParams,
    editor: { modes, choosesPeople },
}: {
    context: ChurchContext;
    searchParams: Promise<SearchParams>;
    editor: Awaited<ReturnType<typeof knowledgeEditor>>;
}) {
    const [{ categories }, sources, ministries] = await Promise.all([
        categoryChoices(context),
        searchParams.then((params) => sourcesPage(context, params)),
        ministryChoices(context),
    ]);
    return (
        <EditorKnowledge
            churchId={context.church.id}
            categories={categories}
            {...sources}
            ministries={ministries}
            modes={modes}
            choosesPeople={choosesPeople}
        />
    );
}

export default withMessages("(app)/[church]/knowledge/page", Page);
