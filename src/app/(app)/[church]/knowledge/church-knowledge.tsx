import type { ComponentType } from "react";
import type { AdministratorKnowledgeProps } from "@/components/assistant/administrator-knowledge";
import type { Named } from "@/components/assistant/knowledge-api";
import { getKnowledgeUsage, listDelegates } from "@/features/assistant/service";
import type { ChurchContext } from "@/features/churches/service";
import { categoriesPage, categoryChoices, historyPage, type SearchParams, sourcesPage, withVersion } from "./sources";

/** The administrator's screen with what it reads. The page around it checks who opens it, and may wait for it in a `<Suspense>`. */
export async function ChurchKnowledge({
    context,
    searchParams,
    ministries,
    Screen,
}: {
    context: ChurchContext;
    searchParams: Promise<SearchParams>;
    /** Those already read by the page, or on their way */
    ministries: Named[] | Promise<Named[]>;
    /** `AdministratorKnowledge`, or its split version where an editor may come instead */
    Screen: ComponentType<AdministratorKnowledgeProps>;
}) {
    const choices = categoryChoices(context);
    const [{ categories }, categoryPage, sources, history, delegates, usage, ministryChoices] = await Promise.all([
        choices,
        Promise.all([searchParams, choices]).then(([params, all]) => categoriesPage(context, params, all)),
        searchParams.then((params) => sourcesPage(context, params)),
        searchParams.then((params) => historyPage(context, params)),
        listDelegates(context, { page: 1, pageSize: 100 }),
        getKnowledgeUsage(context),
        ministries,
    ]);
    return (
        <Screen
            churchId={context.church.id}
            categories={categories}
            categoryPage={categoryPage}
            history={history}
            {...sources}
            delegates={delegates.data.map(withVersion)}
            usage={usage}
            ministries={ministryChoices}
        />
    );
}
