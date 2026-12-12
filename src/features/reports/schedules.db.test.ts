import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, deleteMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { archivePosition, createPosition, updatePosition } from "@/features/positions/service";
import { removePerson } from "@/features/privacy/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService, updateService } from "@/features/services/service";
import { acceptSwap, createSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import {
    answer,
    deactivateLink,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    publishedService,
    regularLogin,
} from "@test/db/factories";
import { reportsChurch } from "@test/db/reports";
import { type SchedulesReport, schedulesQuery } from "./schemas";
import { schedulesReport } from "./service";

// Schedules per period: each Service of the period with a Published Schedule, its Ministries, their
// Positions as published and the people assigned, each with where their Assignment stands.

afterEach(() => vi.useRealTimers());

const query = (input: Record<string, unknown> = {}) => schedulesQuery.parse({ from: "2028-06-01", to: "2028-06-30", ...input });

/** The Report as lines: each Service, then each person's place in it ("Ministry/Position: name status"). */
const lines = (report: SchedulesReport) =>
    report.services.flatMap((service) => [
        `${service.localDate} ${service.startTime} ${service.name}${service.cancelled ? " cancelled" : ""}`,
        ...service.ministries.flatMap((ministry) =>
            ministry.positions.flatMap((position) =>
                position.assignments.map(
                    ({ person, removed, status }) =>
                        `${ministry.name}/${position.name ?? "General"}: ${person?.name ?? (removed ? "removed" : "awaiting")} ${status}`,
                ),
            ),
        ),
    ]);

describe("schedulesReport", () => {
    it("lists each Service in date and start time order, its Ministries and Positions as published, and who holds each place", async () => {
        const f = await reportsChurch();
        const [alice, bob, carol] = await Promise.all(["Alice", "Bob", "Carol"].map((name) => f.member(name, [f.sound.id, f.music.id])));
        const evening = await publishedService(f.admin, {
            name: "Vespers",
            localDate: "2028-06-10",
            startTime: "18:00",
            endTime: "19:00",
            schedules: [
                {
                    ministryId: f.music.id,
                    positions: [{ positionId: f.singer, coverage: 1 }],
                    assignments: [alice, bob].map((person) => ({ personId: person!.personId, positionId: f.singer })),
                },
            ],
        });
        const morning = await publishedService(f.admin, {
            name: "Sabbath",
            localDate: "2028-06-10",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id, coverage: 3 }],
                    assignments: [alice, carol].map((person) => ({ personId: person!.personId, positionId: f.operator.id })),
                },
                {
                    ministryId: f.music.id,
                    positions: [{ positionId: f.singer }],
                    assignments: [{ personId: bob!.personId, positionId: f.singer }],
                },
            ],
        });
        await answer(alice!.context, morning.assignmentOf(f.sound.id, alice!.personId), "confirm");

        const report = await schedulesReport(f.admin, query());

        const pending = (personId: string, name: string) => ({
            id: expect.any(String),
            person: { id: personId, name, guest: false, inactive: false },
            removed: false,
            awaitingConsent: false,
            status: "pending",
        });
        expect(report).toEqual({
            filters: {
                from: "2028-06-01",
                to: "2028-06-30",
                includeGuests: true,
                ministries: [
                    { id: f.music.id, name: "Music", deleted: false },
                    { id: f.sound.id, name: "Sound", deleted: false },
                ],
            },
            services: [
                {
                    id: morning.service.id,
                    name: "Sabbath",
                    localDate: "2028-06-10",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    timeZone: "America/Sao_Paulo",
                    cancelled: false,
                    ended: false,
                    ministries: [
                        {
                            id: f.music.id,
                            name: "Music",
                            deleted: false,
                            positions: [
                                {
                                    positionId: f.singer,
                                    name: null,
                                    target: 1,
                                    filled: 1,
                                    vacant: 0,
                                    overTarget: 0,
                                    assignments: [pending(bob!.personId, "Bob")],
                                },
                            ],
                        },
                        {
                            id: f.sound.id,
                            name: "Sound",
                            deleted: false,
                            positions: [
                                {
                                    positionId: f.operator.id,
                                    name: "Operator",
                                    target: 3,
                                    filled: 2,
                                    vacant: 1,
                                    overTarget: 0,
                                    assignments: [
                                        { ...pending(alice!.personId, "Alice"), status: "confirmed" },
                                        pending(carol!.personId, "Carol"),
                                    ],
                                },
                            ],
                        },
                    ],
                },
                expect.objectContaining({
                    id: evening.service.id,
                    startTime: "18:00",
                    ministries: [
                        expect.objectContaining({
                            positions: [expect.objectContaining({ target: 1, filled: 2, vacant: 0, overTarget: 1 })],
                        }),
                    ],
                }),
            ],
        });
    });

    /** Sound with one Operator, at a Service, filled by these people. */
    const operators = (f: Awaited<ReturnType<typeof reportsChurch>>, people: { personId: string }[], coverage = people.length) => ({
        ministryId: f.sound.id,
        positions: [{ positionId: f.operator.id, coverage }],
        assignments: people.map(({ personId }) => ({ personId, positionId: f.operator.id })),
    });

    it("lists a cancelled Service without Assignments and a rescheduled one at its current date and hours, never a Draft or a deleted one", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const cancelled = await publishedService(f.admin, {
            name: "Picnic",
            localDate: "2028-06-10",
            schedules: [operators(f, [alice])],
        });
        const moved = await publishedService(f.admin, { name: "Choir", localDate: "2028-07-08", schedules: [operators(f, [alice])] });
        const gone = await publishedService(f.admin, { name: "Gone", localDate: "2028-06-11", schedules: [operators(f, [alice])] });
        await createService(f.admin, {
            name: "Draft",
            localDate: "2028-06-12",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        await changeServiceStatus(f.admin, cancelled.service.id, "cancel");
        await updateService(f.admin, moved.service.id, { localDate: "2028-06-20", startTime: "15:00", endTime: "16:00" });
        await db.service.update({ where: { id: gone.service.id }, data: { deletedAt: new Date() } });

        const report = await schedulesReport(f.admin, query());

        expect(lines(report)).toEqual(["2028-06-10 09:00 Picnic cancelled", "2028-06-20 15:00 Choir", "Sound/Operator: Alice pending"]);
        expect(report.services[0]!.ministries).toEqual([]);
        expect(report.services[1]!.endTime).toBe("16:00");
    });

    it("shows whoever holds the Assignment after a Swap, keeps who declined once the place is filled, and reads silence as No response when the Service ends", async () => {
        const f = await reportsChurch();
        const [alice, bob, carol, dave] = await Promise.all(["Alice", "Bob", "Carol", "Dave"].map((name) => f.member(name, [f.sound.id])));
        const first = await publishedService(f.admin, { name: "First", localDate: "2028-06-10", schedules: [operators(f, [alice!])] });
        const second = await publishedService(f.admin, {
            name: "Second",
            localDate: "2028-06-17",
            schedules: [operators(f, [bob!, carol!])],
        });
        const aliceFirst = first.assignmentOf(f.sound.id, alice!.personId);
        const bobSecond = second.assignmentOf(f.sound.id, bob!.personId);
        await answer(alice!.context, aliceFirst, "confirm");
        await answer(bob!.context, bobSecond, "confirm");
        const swap = await createSwap(alice!.context, {
            kind: "swap",
            requesterAssignmentId: aliceFirst.id,
            requesterSchedulePublishedAt: aliceFirst.publishedAt,
            targetAssignmentId: bobSecond.id,
            targetSchedulePublishedAt: bobSecond.publishedAt,
            reason: null,
        });
        await acceptSwap(bob!.context, swap.id);
        await answer(carol!.context, second.assignmentOf(f.sound.id, carol!.personId), "decline");
        await addAssignment(f.admin, bobSecond.key, { personId: dave!.personId, positionId: f.operator.id });
        const status = async () => {
            const report = await schedulesReport(f.admin, query({ from: "2028-06-10" }));
            return lines(report).toSorted();
        };

        expect(await status()).toEqual(
            [
                "2028-06-10 09:00 First",
                "Sound/Operator: Bob confirmed",
                "2028-06-17 09:00 Second",
                "Sound/Operator: Alice confirmed",
                "Sound/Operator: Dave pending",
                "Sound/Operator: Carol declined",
            ].toSorted(),
        );
        const [, position] = (await schedulesReport(f.admin, query())).services.map((service) => service.ministries[0]!.positions[0]!);
        expect([position!.target, position!.filled, position!.vacant, position!.overTarget]).toEqual([2, 2, 0, 0]);
        // Who declined comes after whoever holds the places
        expect(position!.assignments.at(-1)!.person!.name).toBe("Carol");

        // 2028-06-17 11:00 in São Paulo is 14:00 UTC
        vi.setSystemTime(new Date("2028-06-17T13:59:59.999Z"));
        expect(await status()).toContain("Sound/Operator: Dave pending");
        vi.setSystemTime(new Date("2028-06-17T14:00:00Z"));
        expect(await status()).toContain("Sound/Operator: Dave noResponse");
        expect((await schedulesReport(f.admin, query())).services.map(({ ended }) => ended)).toEqual([true, true]);
    });

    it("names Positions as published after a rename or an archive, and one left out of a republication as the person declined it", async () => {
        const f = await reportsChurch();
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id])));
        const camera = await createPosition(f.admin, f.sound.id, { name: "Camera", defaultCoverage: 1 });
        const { service, assignmentOf } = await publishedService(f.admin, {
            name: "Sabbath",
            localDate: "2028-06-10",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id }, { positionId: camera.id }],
                    assignments: [
                        { personId: alice!.personId, positionId: f.operator.id },
                        { personId: bob!.personId, positionId: camera.id },
                    ],
                },
            ],
        });
        await updatePosition(f.admin, f.sound.id, f.operator.id, { name: "Mixing desk" });
        await archivePosition(f.admin, f.sound.id, camera.id);

        expect(lines(await schedulesReport(f.admin, query()))).toEqual([
            "2028-06-10 09:00 Sabbath",
            "Sound/Camera: Bob pending",
            "Sound/Operator: Alice pending",
        ]);

        // Bob declined Camera, then the Service was cancelled, reopened, planned without it and published again
        await answer(bob!.context, assignmentOf(f.sound.id, bob!.personId), "decline");
        await changeServiceStatus(f.admin, service.id, "cancel");
        await changeServiceStatus(f.admin, service.id, "reopen");
        await updateService(f.admin, service.id, {
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        await db.position.update({ where: { id: camera.id }, data: { name: "Video" } });
        await publishSchedule(f.admin, { serviceId: service.id, ministryId: f.sound.id });

        const report = await schedulesReport(f.admin, query());
        expect(lines(report)).toEqual(["2028-06-10 09:00 Sabbath", "Sound/Mixing desk: Alice pending", "Sound/Camera: Bob declined"]);
        expect(report.services[0]!.ministries[0]!.positions[1]).toMatchObject({ target: 0, filled: 0, vacant: 0, overTarget: 0 });
    });

    it("marks Guests and inactive Links, shows removed people on each Assignment, and leaves Guests out on request", async () => {
        const f = await reportsChurch();
        const [alice, bob, gone, left] = await Promise.all(["Alice", "Bob", "Gone", "Left"].map((name) => f.member(name, [f.sound.id])));
        const guest = await personWithoutLogin(f.church, { name: "Guest Preacher", guest: true, guestFrom: "Elsewhere" });
        await addMinistryPerson(f.admin, f.sound.id, { personId: guest.person.id });
        await publishedService(f.admin, {
            localDate: "2028-06-03",
            schedules: [operators(f, [alice!, bob!, gone!, left!, { personId: guest.person.id }])],
        });
        vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
        await deactivateLink(await db.link.findFirstOrThrow({ where: { personId: bob!.personId, churchId: f.church.id } }));
        await removePerson(f.admin, gone!.personId, { confirmation: "Gone" });
        await removePerson(f.admin, left!.personId, { confirmation: "Left" });
        const people = async (input = {}) =>
            (await schedulesReport(f.admin, query(input))).services[0]!.ministries[0]!.positions[0]!.assignments.map(
                ({ person, removed }) => [person?.name ?? null, person?.guest ?? null, person?.inactive ?? null, removed],
            );

        expect(await people()).toEqual([
            ["Alice", false, false, false],
            ["Bob", false, true, false],
            [null, null, null, true],
            [null, null, null, true],
            ["Guest Preacher", true, false, false],
        ]);
        expect((await people({ includeGuests: "false" })).map(([name]) => name)).toEqual(["Alice", "Bob", null, null]);
    });

    it("shows people awaiting Consent unnamed to the Instance administrator only", async () => {
        const f = await reportsChurch();
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id])));
        await publishedService(f.admin, { name: "Sabbath", localDate: "2028-06-10", schedules: [operators(f, [alice!, bob!])] });
        await updateChurch(f.admin.actor, f.church.id, { requireConsent: true });
        await db.link.updateMany({ where: { personId: alice!.personId, churchId: f.church.id }, data: { consentState: "given" } });
        const instance = await instanceAdministrator();

        const report = await schedulesReport(await resolveChurchContext(instance.actor, { id: f.church.id }), query());

        expect(report.services[0]!.ministries[0]!.positions[0]!.assignments.map(({ id: _, ...rest }) => rest)).toEqual([
            {
                person: { id: alice!.personId, name: "Alice", guest: false, inactive: false },
                removed: false,
                awaitingConsent: false,
                status: "pending",
            },
            { person: null, removed: false, awaitingConsent: true, status: "pending" },
        ]);
        expect(lines(await schedulesReport(await resolveChurchContext(f.admin.actor, { id: f.church.id }), query()))).toContain(
            "Sound/Operator: Bob pending",
        );
    });

    it("gives a leader only the Ministries they lead, 404 for another, and keeps a deleted Ministry for administrators", async () => {
        const f = await reportsChurch();
        const youth = await createMinistry(f.admin, { name: "Youth", icon: "users", description: null });
        const alice = await f.member("Alice", [f.sound.id, youth.id]);
        const usher = implicitPositionId(youth.id);
        await publishedService(f.admin, {
            name: "Sabbath",
            localDate: "2028-06-03",
            schedules: [
                operators(f, [alice]),
                {
                    ministryId: youth.id,
                    positions: [{ positionId: usher }],
                    assignments: [{ personId: alice.personId, positionId: usher }],
                },
            ],
        });
        const youthOnly = await publishedService(f.admin, {
            name: "Youth night",
            localDate: "2028-06-04",
            schedules: [
                {
                    ministryId: youth.id,
                    positions: [{ positionId: usher }],
                    assignments: [{ personId: alice.personId, positionId: usher }],
                },
            ],
        });
        const leader = await regularLogin({ name: "Leader" });
        await linkLogin(leader.login, f.church);
        await nameMinistryLeader(f.admin, f.sound.id, { personId: leader.login.personId });
        const leaderContext = await resolveChurchContext(leader.actor, { id: f.church.id });

        // A Service with none of their Ministries is not theirs to see, cancelled or not
        expect(lines(await schedulesReport(leaderContext, query()))).toEqual(["2028-06-03 09:00 Sabbath", "Sound/Operator: Alice pending"]);
        await expect(schedulesReport(leaderContext, query({ ministryId: youth.id }))).rejects.toMatchObject({
            status: 404,
            code: "MINISTRY_NOT_FOUND",
        });
        await expect(schedulesReport(alice.context, query())).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });

        vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
        await deleteMinistry(f.admin, youth.id);
        const report = await schedulesReport(f.admin, query({ ministryId: youth.id }));
        expect(report.services.map(({ id }) => id)).toContain(youthOnly.service.id);
        expect(report.services[0]!.ministries).toMatchObject([{ id: youth.id, name: "Youth", deleted: true }]);
    });

    it("refuses a period over 366 days, and records each request in the audit log with its format", async () => {
        const f = await reportsChurch();
        await expect(schedulesReport(f.admin, query({ from: "2028-01-01", to: "2029-01-01" }))).rejects.toMatchObject({
            status: 400,
            code: "REPORT_PERIOD_TOO_LONG",
        });

        await schedulesReport(f.admin, query({ ministryId: f.sound.id }), "pdf");

        const { data } = await listChurchAuditLogs(f.admin, listAuditLogsQuery.parse({ action: "report.generated" }));
        expect(data.map(({ metadata }) => metadata)).toEqual([
            {
                report: "schedules",
                format: "pdf",
                from: "2028-06-01",
                to: "2028-06-30",
                ministryIds: [f.sound.id],
                includeGuests: true,
            },
        ]);
    });
});
