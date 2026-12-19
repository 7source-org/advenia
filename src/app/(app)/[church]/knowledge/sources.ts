import { listCategories, listSources } from "@/features/assistant/service";
import { knowledgeCategoriesQuery, knowledgeSourcesQuery, sourceSummaryView } from "@/features/assistant/schemas";
import type { ChurchContext } from "@/features/churches/service";

/** A row's version as the client components read it. */
export const withVersion = <T extends { updatedAt: Date }>(row: T) => ({ ...row, updatedAt: row.updatedAt.toISOString() });

/**
 * What the knowledge screens show the actor: a page of categories, every category to choose from and a page of sources,
 * paged and sorted through the URL (an invalid value falls back to the first page, newest first).
 */
export async function knowledgeLists(context: ChurchContext, params: Record<string, string | string[] | undefined>) {
    const { page, sort, approval } = params;
    const parsed = knowledgeSourcesQuery.safeParse({ page, sort, approval, pageSize: 10 });
    const query = parsed.success ? parsed.data : knowledgeSourcesQuery.parse({ pageSize: 10 });
    const [categories, choices, sources] = await Promise.all([
        listCategories(context, knowledgeCategoriesQuery.parse({ pageSize: 10 })),
        listCategories(context, knowledgeCategoriesQuery.parse({ pageSize: 100 })),
        listSources(context, query),
    ]);
    const date = (value: Date | null) => value?.toISOString() ?? null;
    return {
        categories: { ...categories, data: categories.data.map(withVersion) },
        choices: choices.data.map(withVersion),
        sources: {
            ...sources,
            data: sourceSummaryView.array().parse(
                sources.data.map((row) => ({
                    ...withVersion(row),
                    startsAt: date(row.startsAt),
                    endsAt: date(row.endsAt),
                    checkedAt: date(row.checkedAt),
                    fetchedAt: date(row.fetchedAt),
                })),
            ),
        },
        sort: query.sort,
        approval: query.approval === "pending" ? ("pending" as const) : undefined,
    };
}
