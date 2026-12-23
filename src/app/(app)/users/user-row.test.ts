import { expect, test } from "vitest";
import type { User } from "@/features/users/schemas";
import { toUserRow } from "./user-row";

const user: User = {
    id: "user-1",
    name: "Ana Quintela",
    email: "ana@example.com",
    image: "/api/v1/users/user-1/avatar?v=1",
    role: "admin",
    active: true,
    emailVerified: true,
    createdAt: new Date("2026-01-02T03:04:05Z"),
    updatedAt: new Date("2026-02-03T04:05:06Z"),
};

test("a row of the Users table has only what it and its actions use", () => {
    expect(toUserRow(user)).toStrictEqual({
        id: "user-1",
        name: "Ana Quintela",
        email: "ana@example.com",
        image: "/api/v1/users/user-1/avatar?v=1",
        role: "admin",
        active: true,
        createdAt: new Date("2026-01-02T03:04:05Z"),
        updatedAt: "2026-02-03T04:05:06.000Z",
    });
});
