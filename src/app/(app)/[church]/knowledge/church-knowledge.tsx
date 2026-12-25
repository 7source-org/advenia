import type { ComponentType } from "react";
import type { AdministratorKnowledgeProps } from "@/components/assistant/administrator-knowledge";
import type { Named } from "@/components/assistant/knowledge-api";
import { getKnowledgeUsage, listDelegates } from "@/features/assistant/service";
import type { ChurchContext } from "@/features/churches/service";
import { categoryChoices, type SearchParams, sourcesPage, withVersion } from "./sources";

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
    const [{ categories, total }, sources, delegates, usage, ministryChoices] = await Promise.all([
        categoryChoices(context),
        searchParams.then((params) => sourcesPage(context, params)),
        listDelegates(context, { page: 1, pageSize: 100 }),
        getKnowledgeUsage(context),
        ministries,
    ]);
    return (
        <Screen
            churchId={context.church.id}
            categories={categories}
            categoryTotal={total}
            {...sources}
            delegates={delegates.data.map(withVersion)}
            usage={usage}
            ministries={ministryChoices}
        />
    );
}
