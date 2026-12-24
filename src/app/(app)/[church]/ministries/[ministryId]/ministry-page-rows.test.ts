import { expect, test } from "vitest";
import type { MinistryPerson } from "@/features/ministries/schemas";
import { toMinistryRow } from "../ministry-row";
import { toLeaderRow, toServingRow } from "./ministry-page-rows";

const piano = { id: "pos-1", name: "Piano" };
const ana: MinistryPerson = {
    personId: "p1",
    name: "Ana",
    photo: "/photo",
    phone: "+254712345678",
    email: "ana@example.com",
    active: true,
    allPositions: false,
    positions: [piano],
    hasNoActivePositions: false,
    updatedAt: new Date("2028-01-02T03:04:05Z"),
};
const manager = { viewerId: "p1", country: "KE", canEditPositions: true };

test("a person's row has only what it shows and what its dialogs use", () => {
    expect(toServingRow(ana, manager)).toStrictEqual({
        id: "p1",
        name: "Ana",
        photo: "/photo",
        minor: false,
        self: true,
        active: true,
        phone: { number: "+254712345678", label: "0712 345678" },
        email: "ana@example.com",
        allPositions: false,
        positions: [piano],
        withoutPosition: false,
        version: "2028-01-02T03:04:05.000Z",
    });
});

test("who does not manage the Ministry gets no version, and an inactive person's Positions are left out", () => {
    expect(toServingRow(ana, { ...manager, canEditPositions: false }).version).toBeNull();
    expect(toServingRow({ ...ana, active: false }, manager)).toMatchObject({ active: false, positions: [], version: null });
});

test("a leader's row has no more than their name, photo and marks", () => {
    expect(toLeaderRow(ana, "p2")).toStrictEqual({ id: "p1", name: "Ana", photo: "/photo", minor: false, self: false });
});

test("the actions of a Ministry's card get no leaders, note or standing", () => {
    const at = new Date("2028-01-02T03:04:05Z");
    const ministry = {
        id: "m1",
        name: "Music",
        description: null,
        icon: "music",
        color: "violet",
        note: "Private",
        createdAt: at,
    } as const;
    const listed = { ...ministry, updatedAt: at, leaders: [{ personId: "p1", name: "Ana", photo: null }], leading: true };
    expect(toMinistryRow(listed)).toStrictEqual({
        ...{ id: "m1", name: "Music", description: null, icon: "music", color: "violet" },
        updatedAt: "2028-01-02T03:04:05.000Z",
    });
});
