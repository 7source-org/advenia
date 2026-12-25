import { listCategories, listSources } from "@/features/assistant/service";
import { knowledgeCategoriesQuery, knowledgeSourcesQuery, sourceSummaryView } from "@/features/assistant/schemas";
import type { ChurchContext } from "@/features/churches/service";

/** The parameters of a page's address, as Next.js gives them. */
export type SearchParams = Record<string, string | string[] | undefined>;

/** A row's version as the client components read it. */
export const withVersion = <T extends { updatedAt: Date }>(row: T) => ({ ...row, updatedAt: row.updatedAt.toISOString() });

/** The categories the actor may put a source in (the first hundred by title), and how many there are. */
export async function categoryChoices(context: ChurchContext) {
    const { data, pagination } = await listCategories(context, knowledgeCategoriesQuery.parse({ pageSize: 100 }));
    return { categories: data.map(withVersion), total: pagination.total };
}

/**
 * The page of sources that a Knowledge screen shows the actor, paged and sorted through the URL (an invalid value falls back
 * to the first page, newest first).
 */
export async function sourcesPage(context: ChurchContext, { page, sort, approval }: SearchParams) {
    const parsed = knowledgeSourcesQuery.safeParse({ page, sort, approval, pageSize: 10 });
    const query = parsed.success ? parsed.data : knowledgeSourcesQuery.parse({ pageSize: 10 });
    const { data, pagination } = await listSources(context, query);
    const date = (value: Date | null) => value?.toISOString() ?? null;
    return {
        sources: {
            pagination,
            data: sourceSummaryView.array().parse(
                data.map((row) => ({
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
