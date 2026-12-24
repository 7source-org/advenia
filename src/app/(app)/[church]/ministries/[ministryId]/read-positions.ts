import { cache } from "react";
import type { MinistryContext } from "@/features/ministries/service";
import { type ListPositionsQuery, listPositionsQuery } from "@/features/positions/schemas";
import { listPositions } from "@/features/positions/service";
import { MAX_PAGE_SIZE, pageOrLast } from "@/lib/api/pagination";

/** Once per request: the first page of the table is usually also every choice there is. */
const readPage = cache((context: MinistryContext, page: number, pageSize: number, sort: ListPositionsQuery["sort"]) =>
    listPositions(context, context.ministry.id, { page, pageSize, sort }),
);

/** The page of Positions the table shows. */
export const readPositionsPage = (context: MinistryContext, asked: ListPositionsQuery) =>
    pageOrLast(({ page, pageSize, sort }) => readPage(context, page, pageSize, sort), asked);

/** The Positions a person may be limited to, by name: none while the Ministry has only the implicit one. */
export async function readPositionChoices(context: MinistryContext) {
    const { page, pageSize, sort } = listPositionsQuery.parse({});
    const first = await readPage(context, page, pageSize, sort);
    const { data } = first.pagination.total > first.data.length ? await readPage(context, page, MAX_PAGE_SIZE, sort) : first;
    return data.flatMap(({ id, name }) => (name === null ? [] : [{ id, name }]));
}
