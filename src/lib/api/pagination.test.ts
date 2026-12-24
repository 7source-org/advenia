import { describe, expect, it } from "vitest";
import { type PaginationQuery, pageOrLast, sortQuery, toPrismaOrderBy } from "./pagination";

describe("sorting", () => {
    const sort = sortQuery(["name", "createdAt"], "name:asc");

    it("accepts only the allowed fields and directions, with a default", () => {
        expect(sort.parse(undefined)).toBe("name:asc");
        expect(sort.parse("createdAt:desc")).toBe("createdAt:desc");
        expect(sort.safeParse("password:asc").success).toBe(false);
        expect(sort.safeParse("name:sideways").success).toBe(false);
    });

    it("becomes a stable Prisma orderBy", () => {
        expect(toPrismaOrderBy("createdAt:desc")).toEqual([{ createdAt: "desc" }, { id: "asc" }]);
    });
});

describe("a page past the end", () => {
    const list =
        (names: string[]) =>
        async ({ page, pageSize }: PaginationQuery) => ({
            data: names.slice((page - 1) * pageSize, page * pageSize),
            pagination: { page, pageSize, total: names.length },
        });

    it("gives the last page there is", async () => {
        const read = list(["Ana", "Bia", "Caio"]);
        expect(await pageOrLast(read, { page: 9, pageSize: 2 })).toEqual({
            data: ["Caio"],
            pagination: { page: 2, pageSize: 2, total: 3 },
        });
        expect((await pageOrLast(read, { page: 1, pageSize: 2 })).data).toEqual(["Ana", "Bia"]);
    });

    it("gives the first page of an empty list", async () => {
        expect(await pageOrLast(list([]), { page: 3, pageSize: 2 })).toEqual({ data: [], pagination: { page: 1, pageSize: 2, total: 0 } });
    });
});
