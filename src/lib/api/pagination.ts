import { z } from "zod";

export const MAX_PAGE_SIZE = 100;

/** Standard pagination query of list endpoints: `?page=1&pageSize=20` (strings coerced to numbers). */
export const paginationQuery = z.object({
    page: z.coerce.number().int().min(1).default(1).meta({ description: "1-based page number", example: 1 }),
    pageSize: z.coerce
        .number()
        .int()
        .min(1)
        .max(MAX_PAGE_SIZE)
        .default(20)
        .meta({ description: `Items per page (1–${MAX_PAGE_SIZE})`, example: 20 }),
});

export type PaginationQuery = z.infer<typeof paginationQuery>;

/** Standard envelope of list responses — the same shape for the UI and the API. */
export type Paginated<T> = {
    data: T[];
    pagination: { page: number; pageSize: number; total: number };
};

/**
 * One page of a list for a screen: `read` for `query` or, when its page is past the end (the last record of the last page was
 * removed, or an old link), for the last page there is. `pagination.page` says which. The API answers such a page empty.
 */
export async function pageOrLast<Q extends PaginationQuery, List extends Paginated<unknown>>(
    read: (query: Q) => Promise<List>,
    query: Q,
): Promise<List> {
    const asked = await read(query);
    const last = Math.max(1, Math.ceil(asked.pagination.total / asked.pagination.pageSize));
    return query.page > last ? read({ ...query, page: last }) : asked;
}

/** Zod schema of the envelope, for the OpenAPI documentation. */
export const paginatedSchema = <T extends z.ZodType>(item: T) =>
    z.object({
        data: z.array(item),
        pagination: z.object({
            page: z.number().int().meta({ example: 1 }),
            pageSize: z.number().int().meta({ example: 20 }),
            total: z.number().int().meta({ example: 42 }),
        }),
    });

/** `skip`/`take` for Prisma from a pagination query. */
export const toPrismaPage = ({ page, pageSize }: PaginationQuery) => ({ skip: (page - 1) * pageSize, take: pageSize });

export type SortDirection = "asc" | "desc";
export type SortValue<F extends string = string> = `${F}:${SortDirection}`;

/**
 * Standard sort param of list endpoints: `?sort=<field>:asc|desc`, restricted to the fields the service can sort
 * by (documented as an enum in OpenAPI). Use it in the list query: `paginationQuery.extend({ sort: sortQuery([...]) })`.
 */
export function sortQuery<const F extends string>(fields: readonly [F, ...F[]], fallback: SortValue<F>) {
    const values = fields.flatMap((field) => [`${field}:asc`, `${field}:desc`]) as [SortValue<F>, ...SortValue<F>[]];
    // Cast: zod can't prove a generic template literal is one of the enum values (it is, by construction)
    return z.enum(values).default(fallback as never);
}

/** Prisma `orderBy` from a sort value, with `id` as tiebreaker so pages never repeat or skip rows. */
export function toPrismaOrderBy<F extends string>(sort: SortValue<F>) {
    const [field, direction] = sort.split(":") as [F, SortDirection];
    return [{ [field]: direction }, { id: "asc" }] as { [K in F | "id"]?: SortDirection }[];
}
