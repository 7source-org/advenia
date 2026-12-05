import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { createChurchRow, linkLogin, regularLogin, unavailabilityRow } from "@/test/db/factories";
import { createUnavailabilitySchema, updateUnavailabilitySchema } from "./schemas";
import {
    createMyUnavailability,
    deleteMyUnavailability,
    expireUnavailabilities,
    listMyUnavailabilities,
    updateMyUnavailability,
} from "./service";

const t = ((key: string) => key) as never;
const input = (value: Record<string, unknown>) => createUnavailabilitySchema(t).parse(value);
const changes = (value: Record<string, unknown>) => updateUnavailabilitySchema(t).parse(value);
const page = { page: 1, pageSize: 20 };

beforeEach(() => vi.setSystemTime(new Date("2028-11-08T12:00:00Z")));
afterEach(() => vi.useRealTimers());

describe("Declaring my own Unavailability", () => {
    it("records a one-day range that holds in all my Churches and lists it as my own", async () => {
        const { login, actor } = await regularLogin();
        await linkLogin(login, await createChurchRow());

        const { affectedAssignments, ...created } = await createMyUnavailability(
            actor,
            input({ kind: "dates", startDate: "2028-11-12", reason: "  Trip  " }),
        );

        expect(created).toMatchObject({
            scope: "own",
            church: null,
            kind: "dates",
            startDate: "2028-11-12",
            endDate: null,
            weekday: null,
            startTime: null,
            endTime: null,
            reason: "Trip",
        });
        // Not scheduled anywhere: nothing to offer to decline
        expect(affectedAssignments).toEqual([]);
        const listed = await listMyUnavailabilities(actor, page);
        expect(listed).toEqual({ data: [created], pagination: { page: 1, pageSize: 20, total: 1 } });
    });

    it("records a weekday that repeats from the day it is recorded, in my time zone, within hours", async () => {
        const { login, actor } = await regularLogin();
        await db.user.update({ where: { id: login.id }, data: { timeZone: "America/Sao_Paulo" } });
        // 01:00 UTC on the 9th is still the 8th in São Paulo
        vi.setSystemTime(new Date("2028-11-09T01:00:00Z"));

        const created = await createMyUnavailability(
            actor,
            input({ kind: "weekly", weekday: 3, endDate: "2028-12-31", startTime: "19:00", endTime: "21:00" }),
        );

        expect(created).toMatchObject({
            kind: "weekly",
            startDate: "2028-11-08",
            endDate: "2028-12-31",
            weekday: 3,
            startTime: "19:00",
            endTime: "21:00",
            reason: null,
        });
    });
});

describe("What an Unavailability may be", () => {
    it("accepts a range that started last week and ends tomorrow, and refuses one already ended", async () => {
        const { actor } = await regularLogin();

        await expect(
            createMyUnavailability(actor, input({ kind: "dates", startDate: "2028-11-01", endDate: "2028-11-09" })),
        ).resolves.toMatchObject({
            startDate: "2028-11-01",
            endDate: "2028-11-09",
        });
        await expect(
            createMyUnavailability(actor, input({ kind: "dates", startDate: "2028-11-01", endDate: "2028-11-07" })),
        ).rejects.toMatchObject({
            status: 400,
            code: "UNAVAILABILITY_ENDED",
        });
        // A one-day range yesterday has ended too
        await expect(createMyUnavailability(actor, input({ kind: "dates", startDate: "2028-11-07" }))).rejects.toMatchObject({
            code: "UNAVAILABILITY_ENDED",
        });
        await expect(createMyUnavailability(actor, input({ kind: "weekly", weekday: 1, endDate: "2028-11-07" }))).rejects.toMatchObject({
            code: "UNAVAILABILITY_ENDED",
        });
        expect((await listMyUnavailabilities(actor, page)).pagination.total).toBe(1);
    });

    it.each([
        [
            "an end date before the start",
            { kind: "dates", startDate: "2028-11-12", endDate: "2028-11-11" },
            "endDate",
            "unavailabilityEndBeforeStart",
        ],
        [
            "a window ending before it starts",
            { kind: "dates", startDate: "2028-11-12", startTime: "21:00", endTime: "19:00" },
            "endTime",
            "unavailabilityHoursOrder",
        ],
        [
            "an empty window",
            { kind: "dates", startDate: "2028-11-12", startTime: "19:00", endTime: "19:00" },
            "endTime",
            "unavailabilityHoursOrder",
        ],
        ["only one hour", { kind: "dates", startDate: "2028-11-12", startTime: "19:00" }, "endTime", "unavailabilityHoursIncomplete"],
        ["a weekly one without a weekday", { kind: "weekly" }, "weekday", "unavailabilityWeekdayRequired"],
        ["a reason over 200 characters", { kind: "dates", startDate: "2028-11-12", reason: "x".repeat(201) }, "reason", "maxLength"],
    ])("refuses %s", (_case, value, field, message) => {
        const result = createUnavailabilitySchema(t).safeParse(value);
        expect(result.success).toBe(false);
        expect(result.error?.issues).toEqual([expect.objectContaining({ path: [field], message })]);
    });
});

describe("Editing and deleting my own", () => {
    it("changes only the fields sent, keeps a weekly one's first day, and refuses a stale version", async () => {
        const { actor } = await regularLogin();
        const weekly = await createMyUnavailability(actor, input({ kind: "weekly", weekday: 3 }));
        vi.setSystemTime(new Date("2028-11-20T12:00:00Z"));

        const edited = await updateMyUnavailability(
            actor,
            weekly.id,
            changes({ startTime: "19:00", endTime: "21:00", reason: "Night class" }),
            weekly.updatedAt,
        );

        expect(edited).toMatchObject({
            kind: "weekly",
            weekday: 3,
            startDate: "2028-11-08",
            startTime: "19:00",
            endTime: "21:00",
            reason: "Night class",
        });
        await expect(updateMyUnavailability(actor, weekly.id, changes({ reason: null }), weekly.updatedAt)).rejects.toMatchObject({
            status: 412,
        });
        // Back to a range: the dates it gets now
        const range = await updateMyUnavailability(actor, weekly.id, changes({ kind: "dates", startDate: "2028-11-25", reason: null }));
        expect(range).toMatchObject({ kind: "dates", startDate: "2028-11-25", endDate: null, weekday: null, reason: null });
    });

    it("refuses an edit that leaves it inconsistent or ended", async () => {
        const { actor } = await regularLogin();
        const range = await createMyUnavailability(actor, input({ kind: "dates", startDate: "2028-11-10", endDate: "2028-11-12" }));

        await expect(updateMyUnavailability(actor, range.id, changes({ endDate: "2028-11-09" }))).rejects.toMatchObject({
            status: 400,
            code: "UNAVAILABILITY_END_BEFORE_START",
        });
        await expect(updateMyUnavailability(actor, range.id, changes({ startTime: "19:00" }))).rejects.toMatchObject({
            code: "UNAVAILABILITY_HOURS_INCOMPLETE",
        });
        await expect(
            updateMyUnavailability(actor, range.id, changes({ startDate: "2028-11-01", endDate: "2028-11-07" })),
        ).rejects.toMatchObject({
            code: "UNAVAILABILITY_ENDED",
        });
    });

    it("asks for the first day when a weekly one turns into dates", async () => {
        const { actor } = await regularLogin();
        const weekly = await createMyUnavailability(actor, input({ kind: "weekly", weekday: 3 }));

        await expect(updateMyUnavailability(actor, weekly.id, changes({ kind: "dates" }))).rejects.toMatchObject({
            status: 400,
            code: "UNAVAILABILITY_START_DATE_REQUIRED",
        });
        const dates = await updateMyUnavailability(actor, weekly.id, changes({ kind: "dates", startDate: "2028-11-20" }));
        expect(dates).toMatchObject({ kind: "dates", startDate: "2028-11-20", endDate: null, weekday: null });
    });

    it("erases one when deleted", async () => {
        const { actor } = await regularLogin();
        const range = await createMyUnavailability(actor, input({ kind: "dates", startDate: "2028-11-10" }));

        await expect(deleteMyUnavailability(actor, range.id, new Date(0))).rejects.toMatchObject({ status: 412 });
        await deleteMyUnavailability(actor, range.id, range.updatedAt);

        expect((await listMyUnavailabilities(actor, page)).data).toEqual([]);
        expect(await db.unavailability.count()).toBe(0);
    });

    it("never shows, edits or deletes another person's", async () => {
        const owner = await regularLogin();
        const other = await regularLogin();
        const range = await createMyUnavailability(owner.actor, input({ kind: "dates", startDate: "2028-11-10" }));

        expect((await listMyUnavailabilities(other.actor, page)).data).toEqual([]);
        await expect(updateMyUnavailability(other.actor, range.id, changes({ reason: "Mine" }))).rejects.toMatchObject({
            status: 404,
            code: "UNAVAILABILITY_NOT_FOUND",
        });
        await expect(deleteMyUnavailability(other.actor, range.id)).rejects.toMatchObject({
            status: 404,
            code: "UNAVAILABILITY_NOT_FOUND",
        });
        expect((await listMyUnavailabilities(owner.actor, page)).data).toHaveLength(1);
    });

    it("audits every change as an account act with ids and field names, never dates, hours or the reason", async () => {
        const { login, actor } = await regularLogin();
        const range = await createMyUnavailability(actor, input({ kind: "dates", startDate: "2028-11-10", reason: "Hospital stay" }));
        await updateMyUnavailability(actor, range.id, changes({ startTime: "08:00", endTime: "12:00", reason: "Surgery" }));
        await deleteMyUnavailability(actor, range.id);

        const entries = await db.auditLog.findMany({
            select: { action: true, userId: true, churchId: true, entity: true, entityId: true, metadata: true },
            orderBy: { createdAt: "asc" },
        });
        expect(entries).toEqual([
            {
                action: "unavailability.create",
                userId: login.id,
                churchId: null,
                entity: "unavailability",
                entityId: range.id,
                metadata: null,
            },
            {
                action: "unavailability.update",
                userId: login.id,
                churchId: null,
                entity: "unavailability",
                entityId: range.id,
                metadata: { fields: ["startTime", "endTime", "reason"] },
            },
            {
                action: "unavailability.delete",
                userId: login.id,
                churchId: null,
                entity: "unavailability",
                entityId: range.id,
                metadata: null,
            },
        ]);
    });
});

describe("Past Unavailabilities are erased", () => {
    it("erases those ended before yesterday's UTC date, keeps those ending yesterday or later and open-ended weekly ones, unaudited", async () => {
        const { login } = await regularLogin();
        const own = { personId: login.personId };
        // On the 8th (UTC) yesterday's UTC date is the 7th: only what ended by the 6th is past in every time zone
        await unavailabilityRow(own, { startDate: "2028-11-01", endDate: "2028-11-06" });
        await unavailabilityRow(own, { startDate: "2028-11-06" });
        await unavailabilityRow(own, { kind: "weekly", weekday: 2, startDate: "2028-10-01", endDate: "2028-11-05" });
        const endingYesterday = await unavailabilityRow(own, { startDate: "2028-11-07" });
        const endingToday = await unavailabilityRow(own, { startDate: "2028-11-01", endDate: "2028-11-08" });
        const openWeekly = await unavailabilityRow(own, { kind: "weekly", weekday: 3, startDate: "2028-01-05" });

        expect(await expireUnavailabilities()).toBe(3);

        const kept = await db.unavailability.findMany({ select: { id: true }, orderBy: { id: "asc" } });
        expect(kept.map(({ id }) => id)).toEqual([endingYesterday.id, endingToday.id, openWeekly.id].toSorted());
        expect(await db.auditLog.count()).toBe(0);
    });
});
