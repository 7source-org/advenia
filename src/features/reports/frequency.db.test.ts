import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext } from "@/features/churches/service";
import { createMinistry, deleteMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { updatePosition } from "@/features/positions/service";
import { removePerson } from "@/features/privacy/service";
import { changeServiceStatus } from "@/features/services/service";
import { implicitPositionId } from "@/features/services/plan";
import { db } from "@/lib/db";
import { answer, instanceAdministrator, linkLogin, personWithoutLogin, publishedService, regularLogin } from "@test/db/factories";
import { reportsChurch } from "@test/db/reports";
import { frequencyQuery } from "./schemas";
import { frequencyReport, reportMinistries } from "./service";

// Frequency per Ministry: per Ministry and Position, the Services of the period, Coverage targets,
// places filled (Confirmed + Pending) and vacant, any excess over target, and confirmation and decline rates.

afterEach(() => vi.useRealTimers());

const query = (input: Record<string, unknown>) => frequencyQuery.parse({ from: "2028-06-01", to: "2028-06-30", ...input });

/** The figures of a row, in the contract's order. */
const figures = (row: {
    services: number;
    target: number;
    filled: number;
    vacant: number;
    overTarget: number;
    confirmed: number;
    pending: number;
    declined: number;
    confirmationRate: number | null;
    declineRate: number | null;
}) => ({
    services: row.services,
    target: row.target,
    filled: row.filled,
    vacant: row.vacant,
    overTarget: row.overTarget,
    confirmed: row.confirmed,
    pending: row.pending,
    declined: row.declined,
    confirmationRate: row.confirmationRate,
    declineRate: row.declineRate,
});

describe("frequencyReport", () => {
    it("counts filled as Confirmed plus Pending, vacant never below zero with the excess over target, and rates on one base", async () => {
        const f = await reportsChurch();
        const people = await Promise.all(["Alice", "Bob", "Carol", "Dave"].map((name) => f.member(name, [f.sound.id, f.music.id])));
        const [alice, bob, carol, dave] = people;
        // Sound: target 3 with 2 Confirmed and 1 Pending; Music: target 2 with 3 filled and 1 Declined
        const service = await publishedService(f.admin, {
            localDate: "2028-06-10",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id, coverage: 3 }],
                    assignments: [alice, bob, carol].map((person) => ({ personId: person!.personId, positionId: f.operator.id })),
                },
                {
                    ministryId: f.music.id,
                    positions: [{ positionId: f.singer, coverage: 2 }],
                    assignments: people.map((person) => ({ personId: person!.personId, positionId: f.singer })),
                },
            ],
        });
        await answer(alice!.context, service.assignmentOf(f.sound.id, alice!.personId), "confirm");
        await answer(bob!.context, service.assignmentOf(f.sound.id, bob!.personId), "confirm");
        await answer(alice!.context, service.assignmentOf(f.music.id, alice!.personId), "confirm");
        await answer(dave!.context, service.assignmentOf(f.music.id, dave!.personId), "decline");

        const report = await frequencyReport(f.admin, query({}));

        expect(report.ministries.map(({ id, name, deleted }) => ({ id, name, deleted }))).toEqual([
            { id: f.music.id, name: "Music", deleted: false },
            { id: f.sound.id, name: "Sound", deleted: false },
        ]);
        const [music, sound] = report.ministries;
        expect(figures(sound!)).toEqual({
            services: 1,
            target: 3,
            filled: 3,
            vacant: 0,
            overTarget: 0,
            confirmed: 2,
            pending: 1,
            declined: 0,
            confirmationRate: 2 / 3,
            declineRate: 0,
        });
        expect(sound!.positions).toEqual([{ positionId: f.operator.id, name: "Operator", ...figures(sound!) }]);
        expect(figures(music!)).toEqual({
            services: 1,
            target: 2,
            filled: 3,
            vacant: 0,
            overTarget: 1,
            confirmed: 1,
            pending: 2,
            declined: 1,
            confirmationRate: 1 / 4,
            declineRate: 1 / 4,
        });
        // The implicit Position has no name: "General" on screen and in files
        expect(music!.positions).toEqual([{ positionId: f.singer, name: null, ...figures(music!) }]);
        expect(figures(report.totals)).toEqual({
            services: 1,
            target: 5,
            filled: 6,
            vacant: 0,
            overTarget: 1,
            confirmed: 3,
            pending: 3,
            declined: 1,
            confirmationRate: 3 / 7,
            declineRate: 1 / 7,
        });
    });

    it("leaves rates null for a Ministry nobody was assigned in, and cancelled Services out", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const sound = {
            ministryId: f.sound.id,
            positions: [{ positionId: f.operator.id, coverage: 2 }],
            assignments: [{ personId: alice.personId, positionId: f.operator.id }],
        };
        await publishedService(f.admin, { localDate: "2028-06-10", schedules: [sound] });
        const cancelled = await publishedService(f.admin, { localDate: "2028-06-17", schedules: [sound] });
        await changeServiceStatus(f.admin, cancelled.service.id, "cancel");

        const report = await frequencyReport(f.admin, query({}));

        expect(report.ministries.map((ministry) => [ministry.name, figures(ministry)])).toEqual([
            [
                "Music",
                {
                    services: 0,
                    target: 0,
                    filled: 0,
                    vacant: 0,
                    overTarget: 0,
                    confirmed: 0,
                    pending: 0,
                    declined: 0,
                    confirmationRate: null,
                    declineRate: null,
                },
            ],
            [
                "Sound",
                {
                    services: 1,
                    target: 2,
                    filled: 1,
                    vacant: 1,
                    overTarget: 0,
                    confirmed: 0,
                    pending: 1,
                    declined: 0,
                    confirmationRate: 0,
                    declineRate: 0,
                },
            ],
        ]);
        expect(report.ministries[0]!.positions).toEqual([]);
    });

    it("sums vacancies and excess per Service: one Service over target never fills another's gap", async () => {
        const f = await reportsChurch();
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id])));
        const sound = (coverage: number, personIds: string[]) => ({
            ministryId: f.sound.id,
            positions: [{ positionId: f.operator.id, coverage }],
            assignments: personIds.map((personId) => ({ personId, positionId: f.operator.id })),
        });
        await publishedService(f.admin, { localDate: "2028-06-10", schedules: [sound(1, [alice!.personId, bob!.personId])] });
        await publishedService(f.admin, { localDate: "2028-06-17", schedules: [sound(2, [alice!.personId])] });

        const [sound1] = (await frequencyReport(f.admin, query({ ministryId: f.sound.id }))).ministries;

        expect([sound1!.services, sound1!.target, sound1!.filled, sound1!.vacant, sound1!.overTarget]).toEqual([2, 3, 3, 1, 1]);
    });

    it("groups a Position by id under the name of its latest publication in the period", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const sound = {
            ministryId: f.sound.id,
            positions: [{ positionId: f.operator.id }],
            assignments: [{ personId: alice.personId, positionId: f.operator.id }],
        };
        await publishedService(f.admin, { localDate: "2028-06-17", schedules: [sound] });
        await updatePosition(f.admin, f.sound.id, f.operator.id, { name: "Sound desk" });
        await publishedService(f.admin, { localDate: "2028-06-10", schedules: [sound] });

        const [ministry] = (await frequencyReport(f.admin, query({ ministryId: f.sound.id }))).ministries;

        expect(ministry!.positions.map(({ positionId, name, services }) => ({ positionId, name, services }))).toEqual([
            { positionId: f.operator.id, name: "Sound desk", services: 2 },
        ]);
    });

    it("names an Assignment left on a Position its publication no longer lists after that Position, with target 0", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        await publishedService(f.admin, {
            localDate: "2028-06-10",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id }],
                    assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                },
            ],
        });
        // A publication that lists only the implicit Position (no service path leaves one behind: the report copes)
        await db.schedule.updateMany({
            where: { ministryId: f.sound.id },
            data: { publishedPositions: [{ positionId: implicitPositionId(f.sound.id), name: null, target: 1 }] },
        });

        const [ministry] = (await frequencyReport(f.admin, query({ ministryId: f.sound.id }))).ministries;

        expect(
            ministry!.positions.map(({ positionId, name, services, target, pending }) => ({ positionId, name, services, target, pending })),
        ).toEqual([
            { positionId: implicitPositionId(f.sound.id), name: null, services: 1, target: 1, pending: 0 },
            { positionId: f.operator.id, name: "Operator", services: 0, target: 0, pending: 1 },
        ]);
    });

    it("counts removed people's Assignments in their Ministry and leaves Guests out on request", async () => {
        const f = await reportsChurch();
        const gone = await f.member("Gone", [f.sound.id]);
        const guest = await personWithoutLogin(f.church, { name: "Guest", guest: true, guestFrom: "Elsewhere" });
        await publishedService(f.admin, {
            localDate: "2028-06-03",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id, coverage: 2 }],
                    assignments: [gone.personId, guest.person.id].map((personId) => ({ personId, positionId: f.operator.id })),
                },
            ],
        });
        // Removal keeps the Assignments of Services already over
        vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
        await removePerson(f.admin, gone.personId, { confirmation: "Gone" });

        const all = await frequencyReport(f.admin, query({ ministryId: f.sound.id }));
        const withoutGuests = await frequencyReport(f.admin, query({ ministryId: f.sound.id, includeGuests: "false" }));

        expect(all.ministries[0]!.pending).toBe(2);
        expect(withoutGuests.ministries[0]!.pending).toBe(1);
    });

    it("still counts a deleted Ministry's past Schedules, marked Deleted and offered to Church administrators only", async () => {
        const f = await reportsChurch();
        const youth = await createMinistry(f.admin, { name: "Youth", icon: "users", description: null });
        const alice = await f.member("Alice", [youth.id]);
        await publishedService(f.admin, {
            localDate: "2028-06-03",
            schedules: [
                {
                    ministryId: youth.id,
                    positions: [{ positionId: implicitPositionId(youth.id) }],
                    assignments: [{ personId: alice.personId, positionId: implicitPositionId(youth.id) }],
                },
            ],
        });
        const leader = await regularLogin({ name: "Leader" });
        await linkLogin(leader.login, f.church);
        await nameMinistryLeader(f.admin, youth.id, { personId: leader.login.personId });
        await nameMinistryLeader(f.admin, f.sound.id, { personId: leader.login.personId });
        vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
        await deleteMinistry(f.admin, youth.id);
        const instance = await instanceAdministrator();
        const leaderContext = await resolveChurchContext(leader.actor, { id: f.church.id });

        for (const context of [f.admin, await resolveChurchContext(instance.actor, { id: f.church.id })]) {
            expect(await reportMinistries(context)).toContainEqual({ id: youth.id, name: "Youth", deleted: true });
            const report = await frequencyReport(context, query({ ministryId: youth.id }));
            expect(report.ministries.map(({ name, deleted, services, pending }) => ({ name, deleted, services, pending }))).toEqual([
                { name: "Youth", deleted: true, services: 1, pending: 1 },
            ]);
        }
        // The leadership went with the Ministry
        expect((await reportMinistries(leaderContext)).map(({ name }) => name)).toEqual(["Sound"]);
        await expect(frequencyReport(leaderContext, query({ ministryId: youth.id }))).rejects.toMatchObject({
            status: 404,
            code: "MINISTRY_NOT_FOUND",
        });
        expect((await frequencyReport(leaderContext, query({}))).ministries.map(({ name }) => name)).toEqual(["Sound"]);
    });

    it("gives a leader of two Ministries both by default and only them", async () => {
        const f = await reportsChurch();
        const youth = await createMinistry(f.admin, { name: "Youth", icon: "users", description: null });
        const leader = await regularLogin({ name: "Leader" });
        await linkLogin(leader.login, f.church);
        await nameMinistryLeader(f.admin, f.sound.id, { personId: leader.login.personId });
        await nameMinistryLeader(f.admin, f.music.id, { personId: leader.login.personId });
        const leaderContext = await resolveChurchContext(leader.actor, { id: f.church.id });

        expect((await frequencyReport(leaderContext, query({}))).ministries.map(({ name }) => name)).toEqual(["Music", "Sound"]);
        expect((await frequencyReport(f.admin, query({}))).ministries.map(({ name }) => name)).toEqual(["Music", "Sound", "Youth"]);
        await expect(frequencyReport(leaderContext, query({ ministryId: youth.id }))).rejects.toMatchObject({ status: 404 });
    });

    it("sorts Ministries by name or by any figure, rates without a base last, and records report.generated", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id, f.music.id]);
        await publishedService(f.admin, {
            localDate: "2028-06-10",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id, coverage: 3 }],
                    assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                },
            ],
        });
        const names = async (sort: string) => (await frequencyReport(f.admin, query({ sort }))).ministries.map(({ name }) => name);

        expect(await names("name:desc")).toEqual(["Sound", "Music"]);
        expect(await names("vacant:asc")).toEqual(["Music", "Sound"]);
        expect(await names("vacant:desc")).toEqual(["Sound", "Music"]);
        // Music, nobody assigned, has no rate: last either way
        expect(await names("confirmationRate:asc")).toEqual(["Sound", "Music"]);
        expect(await names("confirmationRate:desc")).toEqual(["Sound", "Music"]);

        const { data } = await listChurchAuditLogs(f.admin, listAuditLogsQuery.parse({ action: "report.generated", pageSize: 1 }));
        expect(data[0]!.metadata).toEqual({
            report: "frequency",
            format: "json",
            from: "2028-06-01",
            to: "2028-06-30",
            ministryIds: [],
            includeGuests: true,
        });
    });
});
