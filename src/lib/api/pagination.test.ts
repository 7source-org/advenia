import { describe, expect, it } from "vitest";
import { sortQuery, toPrismaOrderBy } from "./pagination";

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
