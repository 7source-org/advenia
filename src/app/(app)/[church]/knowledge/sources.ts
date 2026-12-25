import { knowledgeHistory, listCategories, listSources } from "@/features/assistant/service";
import { knowledgeCategoriesQuery, knowledgeHistoryQuery, knowledgeSourcesQuery, sourceSummaryView } from "@/features/assistant/schemas";
import type { ChurchContext } from "@/features/churches/service";
import { pageOrLast } from "@/lib/api/pagination";

/** The parameters of a page's address, as Next.js gives them. */
export type SearchParams = Record<string, string | string[] | undefined>;

/** A row's version as the client components read it. */
export const withVersion = <T extends { updatedAt: Date }>(row: T) => ({ ...row, updatedAt: row.updatedAt.toISOString() });

/** The categories the actor may put a source in (the first hundred by title), and how many there are. */
export async function categoryChoices(context: ChurchContext) {
    const { data, pagination } = await listCategories(context, knowledgeCategoriesQuery.parse({ pageSize: 100 }));
    return { categories: data.map(withVersion), total: pagination.total };
}

const tablePageSize = 10;

/** The page of the categories' table (`?categoriesPage=`), cut from the choices: only past their hundred is there another read. */
export async function categoriesPage(
    context: ChurchContext,
    { categoriesPage }: SearchParams,
    { categories, total }: Awaited<ReturnType<typeof categoryChoices>>,
) {
    const pageSize = tablePageSize;
    const asked = knowledgeCategoriesQuery.shape.page.safeParse(categoriesPage).data ?? 1;
    const page = Math.min(asked, Math.max(1, Math.ceil(total / pageSize)));
    const end = page * pageSize;
    if (end <= categories.length || categories.length >= total)
        return { data: categories.slice(end - pageSize, end), pagination: { page, pageSize, total } };
    const read = await pageOrLast((query) => listCategories(context, query), knowledgeCategoriesQuery.parse({ page, pageSize }));
    return { ...read, data: read.data.map(withVersion) };
}

/** The page of the change history (`?historyPage=`), read only once it is asked for. */
export async function historyPage(context: ChurchContext, { historyPage }: SearchParams) {
    if (historyPage === undefined) return undefined;
    const page = knowledgeHistoryQuery.shape.page.safeParse(historyPage).data ?? 1;
    const { data, pagination } = await pageOrLast(
        (query) => knowledgeHistory(context, query),
        knowledgeHistoryQuery.parse({ page, pageSize: tablePageSize }),
    );
    return { pagination, data: data.map(({ id, action, user, createdAt }) => ({ id, action, user, createdAt: createdAt.toISOString() })) };
}

/**
 * The page of sources that a Knowledge screen shows the actor, paged and sorted through the URL (an invalid value falls back
 * to the first page, newest first).
 */
export async function sourcesPage(context: ChurchContext, { page, sort, approval }: SearchParams) {
    const parsed = knowledgeSourcesQuery.safeParse({ page, sort, approval, pageSize: 10 });
    const query = parsed.success ? parsed.data : knowledgeSourcesQuery.parse({ pageSize: 10 });
    const { data, pagination } = await pageOrLast((asked) => listSources(context, asked), query);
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
