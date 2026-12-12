import { afterEach, describe, expect, it, vi } from "vitest";
import { listChurchAuditLogs } from "@/features/audit/service";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader, removeMinistryPerson } from "@/features/ministries/service";
import { removePerson } from "@/features/privacy/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService, updateService } from "@/features/services/service";
import { acceptSwap, createSwap, withdrawSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import {
    answer,
    apiKeyActorFor,
    deactivateLink,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    publishedService,
    regularLogin,
} from "@test/db/factories";
import { reportsChurch } from "@test/db/reports";
import { readPdf } from "@test/helpers/pdf";
import { readXlsx, valuesOf } from "@test/helpers/xlsx";
import { participationQuery } from "./schemas";
import { participationFile, participationReport, reportFormat, reportMinistries } from "./service";

// Participation per Person: each person's Assignments in Published Schedules of the period, counted
// as Served, Confirmed (upcoming), Pending/No response and Declined.

afterEach(() => vi.useRealTimers());

const churchFixture = reportsChurch;

const query = (input: Record<string, unknown>) => participationQuery.parse(input);

describe("participationReport", () => {
    it("counts each person's Assignments as Served, Confirmed (upcoming), Pending and Declined, listing who serves with zeros", async () => {
        const f = await churchFixture();
        const alice = await f.member("Alice", [f.sound.id]);
        const bob = await f.member("Bob", [f.sound.id]);
        const carol = await personWithoutLogin(f.church, { name: "Carol" });
        await addMinistryPerson(f.admin, f.sound.id, { personId: carol.person.id });

        const first = await publishedService(f.admin, {
            localDate: "2028-06-03",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id, coverage: 2 }],
                    assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                },
            ],
        });
        const second = await publishedService(f.admin, {
            localDate: "2028-06-10",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id, coverage: 3 }],
                    assignments: [
                        { personId: alice.personId, positionId: f.operator.id },
                        { personId: bob.personId, positionId: f.operator.id },
                    ],
                },
            ],
        });
        const third = await publishedService(f.admin, {
            localDate: "2028-06-17",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id }],
                    assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                },
            ],
        });
        await answer(alice.context, first.assignmentOf(f.sound.id, alice.personId), "confirm");
        await answer(alice.context, third.assignmentOf(f.sound.id, alice.personId), "confirm");
        await answer(bob.context, second.assignmentOf(f.sound.id, bob.personId), "decline");

        // The first Service (09:00–11:00 in São Paulo, UTC-3) has ended; the others have not
        vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
        const report = await participationReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }));

        expect(report.rows).toEqual([
            {
                person: { id: alice.personId, name: "Alice", guest: false, inactive: false },
                removed: false,
                awaitingConsent: false,
                served: 1,
                confirmedUpcoming: 1,
                pendingOrNoResponse: 1,
                declined: 0,
            },
            {
                person: { id: bob.personId, name: "Bob", guest: false, inactive: false },
                removed: false,
                awaitingConsent: false,
                served: 0,
                confirmedUpcoming: 0,
                pendingOrNoResponse: 0,
                declined: 1,
            },
            {
                person: { id: carol.person.id, name: "Carol", guest: false, inactive: false },
                removed: false,
                awaitingConsent: false,
                served: 0,
                confirmedUpcoming: 0,
                pendingOrNoResponse: 0,
                declined: 0,
            },
        ]);
        expect(report.totals).toEqual({ served: 1, confirmedUpcoming: 1, pendingOrNoResponse: 1, declined: 1 });
        expect(report.filters).toEqual({
            from: "2028-06-01",
            to: "2028-06-30",
            includeGuests: true,
            ministries: [
                { id: f.music.id, name: "Music", deleted: false },
                { id: f.sound.id, name: "Sound", deleted: false },
            ],
            sort: "name:asc",
        });
    });

    it("credits only the current holder after an accepted Swap or Handover, and never counts a Draft", async () => {
        const f = await churchFixture();
        const [alice, bob, carol, dave] = await Promise.all(["Alice", "Bob", "Carol", "Dave"].map((name) => f.member(name, [f.sound.id])));
        const sound = (personId: string) => ({
            ministryId: f.sound.id,
            positions: [{ positionId: f.operator.id }],
            assignments: [{ personId, positionId: f.operator.id }],
        });
        const first = await publishedService(f.admin, { localDate: "2028-06-10", schedules: [sound(alice.personId)] });
        const second = await publishedService(f.admin, { localDate: "2028-06-17", schedules: [sound(bob.personId)] });
        const third = await publishedService(f.admin, { localDate: "2028-06-20", schedules: [sound(carol.personId)] });
        const aliceFirst = first.assignmentOf(f.sound.id, alice.personId);
        const bobSecond = second.assignmentOf(f.sound.id, bob.personId);
        const carolThird = third.assignmentOf(f.sound.id, carol.personId);
        await answer(alice.context, aliceFirst, "confirm");
        await answer(bob.context, bobSecond, "confirm");
        await answer(carol.context, carolThird, "confirm");

        const swap = await createSwap(alice.context, {
            kind: "swap",
            requesterAssignmentId: aliceFirst.id,
            requesterSchedulePublishedAt: aliceFirst.publishedAt,
            targetAssignmentId: bobSecond.id,
            targetSchedulePublishedAt: bobSecond.publishedAt,
            reason: null,
        });
        await acceptSwap(bob.context, swap.id);
        const handover = await createSwap(carol.context, {
            kind: "handover",
            requesterAssignmentId: carolThird.id,
            requesterSchedulePublishedAt: carolThird.publishedAt,
            recipientPersonId: dave.personId,
            reason: null,
        });
        await acceptSwap(dave.context, handover.id);
        // A Draft assigning Alice again: not published, never counted
        const draft = await createService(f.admin, {
            name: "Draft",
            localDate: "2028-06-24",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        await addAssignment(
            f.admin,
            { serviceId: draft.id, ministryId: f.sound.id },
            { personId: alice.personId, positionId: f.operator.id },
        );

        const report = await participationReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }));

        const counts = (personId: string) => {
            const row = report.rows.find((entry) => entry.person?.id === personId)!;
            return [row.served, row.confirmedUpcoming, row.pendingOrNoResponse, row.declined];
        };
        expect(counts(alice.personId)).toEqual([0, 1, 0, 0]);
        expect(counts(bob.personId)).toEqual([0, 1, 0, 0]);
        expect(counts(carol.personId)).toEqual([0, 0, 0, 0]);
        expect(counts(dave.personId)).toEqual([0, 1, 0, 0]);
        expect(report.totals).toEqual({ served: 0, confirmedUpcoming: 3, pendingOrNoResponse: 0, declined: 0 });
    });

    it("changes nothing for a Withdrawn or Void request", async () => {
        const f = await churchFixture();
        const [alice, bob, carol, dave] = await Promise.all(["Alice", "Bob", "Carol", "Dave"].map((name) => f.member(name, [f.sound.id])));
        const first = await publishedService(f.admin, {
            localDate: "2028-06-10",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id }],
                    assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                },
            ],
        });
        const second = await publishedService(f.admin, {
            localDate: "2028-06-17",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id, coverage: 2 }],
                    assignments: [{ personId: carol.personId, positionId: f.operator.id }],
                },
            ],
        });
        const aliceFirst = first.assignmentOf(f.sound.id, alice.personId);
        const carolSecond = second.assignmentOf(f.sound.id, carol.personId);
        const withdrawn = await createSwap(alice.context, {
            kind: "handover",
            requesterAssignmentId: aliceFirst.id,
            requesterSchedulePublishedAt: aliceFirst.publishedAt,
            recipientPersonId: bob.personId,
            reason: null,
        });
        await withdrawSwap(alice.context, withdrawn.id);
        await createSwap(carol.context, {
            kind: "handover",
            requesterAssignmentId: carolSecond.id,
            requesterSchedulePublishedAt: carolSecond.publishedAt,
            recipientPersonId: dave.personId,
            reason: null,
        });
        // Dave assigned to the same Position directly: the Handover to him is Void (positionAlreadyFilled)
        await addAssignment(f.admin, carolSecond.key, { personId: dave.personId, positionId: f.operator.id });

        const report = await participationReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }));

        expect(report.rows.map((row) => [row.person?.name, row.pendingOrNoResponse])).toEqual([
            ["Alice", 1],
            ["Bob", 0],
            ["Carol", 1],
            ["Dave", 1],
        ]);
    });

    it("counts a cancelled Service nowhere until reopened and published again, and a rescheduled one in the period of its new date", async () => {
        const f = await churchFixture();
        const alice = await f.member("Alice", [f.sound.id]);
        const sound = {
            ministryId: f.sound.id,
            positions: [{ positionId: f.operator.id }],
            assignments: [{ personId: alice.personId, positionId: f.operator.id }],
        };
        const cancelled = await publishedService(f.admin, { localDate: "2028-06-10", schedules: [sound] });
        const moved = await publishedService(f.admin, { localDate: "2028-06-28", schedules: [sound] });
        const june = query({ from: "2028-06-01", to: "2028-06-30" });
        const july = query({ from: "2028-07-01", to: "2028-07-31" });
        const pending = async (period: typeof june) => (await participationReport(f.admin, period)).rows[0]!.pendingOrNoResponse;

        await changeServiceStatus(f.admin, cancelled.service.id, "cancel");
        expect(await pending(june)).toBe(1);
        // Reopening brings its Schedule back as a Draft: it counts again once published again
        await changeServiceStatus(f.admin, cancelled.service.id, "reopen");
        expect(await pending(june)).toBe(1);
        await publishSchedule(f.admin, { serviceId: cancelled.service.id, ministryId: f.sound.id });
        expect(await pending(june)).toBe(2);

        await updateService(f.admin, moved.service.id, { localDate: "2028-07-02" });
        expect(await pending(june)).toBe(1);
        expect(await pending(july)).toBe(1);
    });

    it("turns Confirmed into Served the instant its Service ends, keeps Pending of an ended Service and Declined after the Position is filled", async () => {
        const f = await churchFixture();
        const [alice, bob, carol, dave] = await Promise.all(["Alice", "Bob", "Carol", "Dave"].map((name) => f.member(name, [f.sound.id])));
        // 09:00–11:00 in São Paulo (UTC-3): it ends at 14:00 UTC
        const service = await publishedService(f.admin, {
            localDate: "2028-06-03",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id, coverage: 3 }],
                    assignments: [alice, bob, carol].map(({ personId }) => ({ personId, positionId: f.operator.id })),
                },
            ],
        });
        await answer(alice.context, service.assignmentOf(f.sound.id, alice.personId), "confirm");
        await answer(carol.context, service.assignmentOf(f.sound.id, carol.personId), "decline");
        // Someone else fills Carol's place: her Declined stays
        await addAssignment(f.admin, service.assignmentOf(f.sound.id, alice.personId).key, {
            personId: dave.personId,
            positionId: f.operator.id,
        });
        const june = query({ from: "2028-06-01", to: "2028-06-30" });
        const counts = async () =>
            (await participationReport(f.admin, june)).rows.map((row) => [
                row.person?.name,
                row.served,
                row.confirmedUpcoming,
                row.pendingOrNoResponse,
                row.declined,
            ]);

        vi.setSystemTime(new Date("2028-06-03T13:59:59.999Z"));
        expect(await counts()).toEqual([
            ["Alice", 0, 1, 0, 0],
            ["Bob", 0, 0, 1, 0],
            ["Carol", 0, 0, 0, 1],
            ["Dave", 0, 0, 1, 0],
        ]);
        vi.setSystemTime(new Date("2028-06-03T14:00:00Z"));
        expect(await counts()).toEqual([
            ["Alice", 1, 0, 0, 0],
            ["Bob", 0, 0, 1, 0],
            ["Carol", 0, 0, 0, 1],
            ["Dave", 0, 0, 1, 0],
        ]);
    });

    it("never treats a Service still under time zone review as ended", async () => {
        const f = await churchFixture();
        const alice = await f.member("Alice", [f.sound.id]);
        const service = await publishedService(f.admin, {
            localDate: "2028-06-03",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id }],
                    assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                },
            ],
        });
        await answer(alice.context, service.assignmentOf(f.sound.id, alice.personId), "confirm");
        // Its hours pending review, as a time zone rules change leaves them (no resolved instants)
        await db.service.update({ where: { id: service.service.id }, data: { startsAt: null, endsAt: null } });

        vi.setSystemTime(new Date("2028-06-10T12:00:00Z"));
        const [row] = (await participationReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }))).rows;

        expect([row!.served, row!.confirmedUpcoming]).toEqual([0, 1]);
    });

    describe("scope", () => {
        /** Sound and Music led by one leader, Youth by nobody; Alice serves in Sound and Youth, Bob in Music. */
        async function scopeFixture() {
            const f = await churchFixture();
            const youth = await createMinistry(f.admin, { name: "Youth", icon: "users", description: null });
            const alice = await f.member("Alice", [f.sound.id, youth.id]);
            const bob = await f.member("Bob", [f.music.id]);
            const leader = await regularLogin({ name: "Leader" });
            await linkLogin(leader.login, f.church);
            await nameMinistryLeader(f.admin, f.sound.id, { personId: leader.login.personId });
            await nameMinistryLeader(f.admin, f.music.id, { personId: leader.login.personId });
            await publishedService(f.admin, {
                localDate: "2028-06-10",
                schedules: [
                    {
                        ministryId: f.sound.id,
                        positions: [{ positionId: f.operator.id }],
                        assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                    },
                    {
                        ministryId: f.music.id,
                        positions: [{ positionId: f.singer }],
                        assignments: [{ personId: bob.personId, positionId: f.singer }],
                    },
                    {
                        ministryId: youth.id,
                        positions: [{ positionId: implicitPositionId(youth.id) }],
                        assignments: [{ personId: alice.personId, positionId: implicitPositionId(youth.id) }],
                    },
                ],
            });
            return { ...f, youth, alice, bob, leader, leaderContext: await resolveChurchContext(leader.actor, { id: f.church.id }) };
        }
        const june = { from: "2028-06-01", to: "2028-06-30" };
        const pendings = (report: { rows: { person: { name: string } | null; pendingOrNoResponse: number }[] }) =>
            report.rows.map((row) => [row.person?.name, row.pendingOrNoResponse]);

        it("gives a leader of two Ministries both by default and only them, never summing a person's Assignments elsewhere", async () => {
            const f = await scopeFixture();

            const report = await participationReport(f.leaderContext, query(june));

            expect(report.filters.ministries.map(({ name }) => name)).toEqual(["Music", "Sound"]);
            // Alice's Youth Assignment is not the leader's to see
            expect(pendings(report)).toEqual([
                ["Alice", 1],
                ["Bob", 1],
            ]);
            expect(pendings(await participationReport(f.leaderContext, query({ ...june, ministryId: f.sound.id })))).toEqual([
                ["Alice", 1],
            ]);
        });

        it("answers 404 MINISTRY_NOT_FOUND to a leader asking for a Ministry they do not lead, or an unknown one", async () => {
            const f = await scopeFixture();

            await expect(
                participationReport(f.leaderContext, query({ ...june, ministryId: [f.sound.id, f.youth.id] })),
            ).rejects.toMatchObject({
                status: 404,
                code: "MINISTRY_NOT_FOUND",
            });
            await expect(participationReport(f.admin, query({ ...june, ministryId: crypto.randomUUID() }))).rejects.toMatchObject({
                status: 404,
                code: "MINISTRY_NOT_FOUND",
            });
        });

        it("gives a Church administrator, the Instance administrator and an API key of either every Ministry", async () => {
            const f = await scopeFixture();
            const instance = await instanceAdministrator();
            const instanceContext = await resolveChurchContext(instance.actor, { id: f.church.id });
            const apiKeyContext = await resolveChurchContext(apiKeyActorFor(instance.login, ["read"]), { id: f.church.id });

            for (const context of [f.admin, instanceContext, apiKeyContext]) {
                const report = await participationReport(context, query(june));
                expect(report.filters.ministries.map(({ name }) => name)).toEqual(["Music", "Sound", "Youth"]);
                expect(pendings(report)).toEqual([
                    ["Alice", 2],
                    ["Bob", 1],
                ]);
            }
        });

        it("offers each caller the Ministries in their reach to filter by", async () => {
            const f = await scopeFixture();
            const member = await resolveChurchContext(f.alice.context.actor, { id: f.church.id });

            expect((await reportMinistries(f.leaderContext)).map(({ name }) => name)).toEqual(["Music", "Sound"]);
            expect((await reportMinistries(f.admin)).map(({ name }) => name)).toEqual(["Music", "Sound", "Youth"]);
            await expect(reportMinistries(member)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        });

        it("answers a caller who may not read Reports 404 before telling them a format is not served", async () => {
            const f = await scopeFixture();
            const member = await resolveChurchContext(f.alice.context.actor, { id: f.church.id });

            expect(reportFormat(f.leaderContext, "text/csv")).toBe("csv");
            expect(() => reportFormat(f.leaderContext, "text/html")).toThrow(expect.objectContaining({ status: 406 }));
            expect(() => reportFormat(member, "text/html")).toThrow(expect.objectContaining({ status: 404, code: "CHURCH_NOT_FOUND" }));
        });

        it("is not found for a linked person without a role, and for a leader's API key once they no longer lead", async () => {
            const f = await scopeFixture();
            const member = await resolveChurchContext(f.alice.context.actor, { id: f.church.id });

            await expect(participationReport(member, query(june))).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
            const leaderKey = await resolveChurchContext(apiKeyActorFor(f.leader.login, ["read"]), { id: f.church.id });
            expect(pendings(await participationReport(leaderKey, query(june)))).toEqual([
                ["Alice", 1],
                ["Bob", 1],
            ]);
        });
    });

    describe("listing", () => {
        it("lists inactive people and those who left only with Assignments, folds removed people into one row and leaves Guests out on request", async () => {
            const f = await churchFixture();
            const [alice, bob, carol, dave] = await Promise.all(
                ["Alice", "Bob", "Carol", "Dave"].map((name) => f.member(name, [f.sound.id])),
            );
            const idle = await f.member("Idle", [f.sound.id]);
            const gone = await f.member("Gone", [f.sound.id]);
            const guest = await personWithoutLogin(f.church, { name: "Guest Preacher", guest: true, guestFrom: "Elsewhere" });
            await addMinistryPerson(f.admin, f.sound.id, { personId: guest.person.id });
            const everyone = [alice, bob, carol, dave, gone, { personId: guest.person.id }];
            await publishedService(f.admin, {
                localDate: "2028-06-03",
                schedules: [
                    {
                        ministryId: f.sound.id,
                        positions: [{ positionId: f.operator.id, coverage: 6 }],
                        assignments: everyone.map(({ personId }) => ({ personId, positionId: f.operator.id })),
                    },
                ],
            });
            // Once the Service is over (Removal keeps only past Assignments): Bob's Link deactivated, Carol and Idle left
            // Sound, Dave and Gone removed
            vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
            const bobLink = await db.link.findFirstOrThrow({ where: { personId: bob.personId, churchId: f.church.id } });
            await deactivateLink(bobLink);
            await removeMinistryPerson(f.admin, f.sound.id, carol.personId);
            await removeMinistryPerson(f.admin, f.sound.id, idle.personId);
            await removePerson(f.admin, dave.personId, { confirmation: "Dave" });
            await removePerson(f.admin, gone.personId, { confirmation: "Gone" });
            const june = { from: "2028-06-01", to: "2028-06-30" };

            const report = await participationReport(f.admin, query(june));

            expect(
                report.rows.map((row) => [
                    row.person?.name ?? null,
                    row.person?.guest,
                    row.person?.inactive,
                    row.removed,
                    row.pendingOrNoResponse,
                ]),
            ).toEqual([
                ["Alice", false, false, false, 1],
                ["Bob", false, true, false, 1],
                ["Carol", false, true, false, 1],
                ["Guest Preacher", true, false, false, 1],
                [null, undefined, undefined, true, 2],
            ]);
            const withoutGuests = await participationReport(f.admin, query({ ...june, includeGuests: "false" }));
            expect(withoutGuests.rows.map((row) => row.person?.name ?? "removed")).toEqual(["Alice", "Bob", "Carol", "removed"]);
            expect(withoutGuests.totals.pendingOrNoResponse).toBe(5);
        });

        it("folds people awaiting Consent into one row for the Instance administrator, while Church administrators and leaders see their names", async () => {
            const f = await churchFixture();
            const alice = await f.member("Alice", [f.sound.id]);
            const bob = await f.member("Bob", [f.sound.id]);
            await f.member("Carol", [f.sound.id]);
            await publishedService(f.admin, {
                localDate: "2028-06-10",
                schedules: [
                    {
                        ministryId: f.sound.id,
                        positions: [{ positionId: f.operator.id, coverage: 2 }],
                        assignments: [alice, bob].map(({ personId }) => ({ personId, positionId: f.operator.id })),
                    },
                ],
            });
            await updateChurch(f.admin.actor, f.church.id, { requireConsent: true });
            // Alice gave Consent; Bob and Carol await it
            await db.link.updateMany({ where: { personId: alice.personId, churchId: f.church.id }, data: { consentState: "given" } });
            const leader = await regularLogin({ name: "Leader" });
            await linkLogin(leader.login, f.church);
            await nameMinistryLeader(f.admin, f.sound.id, { personId: leader.login.personId });
            await db.link.updateMany({ where: { personId: leader.login.personId }, data: { consentState: "given" } });
            const instance = await instanceAdministrator();
            const june = query({ from: "2028-06-01", to: "2028-06-30" });
            const named = (report: Awaited<ReturnType<typeof participationReport>>) =>
                report.rows.map((row) => [row.person?.name ?? null, row.awaitingConsent, row.pendingOrNoResponse]);

            const asInstance = await participationReport(await resolveChurchContext(instance.actor, { id: f.church.id }), june);
            expect(named(asInstance)).toEqual([
                ["Alice", false, 1],
                [null, true, 1],
            ]);
            for (const actor of [f.admin.actor, leader.actor]) {
                const report = await participationReport(await resolveChurchContext(actor, { id: f.church.id }), june);
                expect(named(report)).toEqual([
                    ["Alice", false, 1],
                    ["Bob", false, 1],
                    ["Carol", false, 0],
                ]);
            }
        });

        it("sorts by name or by any count, ties by name", async () => {
            const f = await churchFixture();
            const [, bob, carol] = await Promise.all(["Alice", "Bob", "Carol"].map((name) => f.member(name, [f.sound.id])));
            const assign = (personIds: string[], localDate: string) =>
                publishedService(f.admin, {
                    localDate,
                    schedules: [
                        {
                            ministryId: f.sound.id,
                            positions: [{ positionId: f.operator.id, coverage: 3 }],
                            assignments: personIds.map((personId) => ({ personId, positionId: f.operator.id })),
                        },
                    ],
                });
            await assign([bob.personId, carol.personId], "2028-06-10");
            await assign([carol.personId], "2028-06-17");
            const names = async (sort: string) =>
                (await participationReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30", sort }))).rows.map(
                    (row) => row.person?.name,
                );

            expect(await names("name:desc")).toEqual(["Carol", "Bob", "Alice"]);
            expect(await names("pendingOrNoResponse:desc")).toEqual(["Carol", "Bob", "Alice"]);
            expect(await names("pendingOrNoResponse:asc")).toEqual(["Alice", "Bob", "Carol"]);
            expect(await names("declined:asc")).toEqual(["Alice", "Bob", "Carol"]);
        });
    });

    describe("period", () => {
        it("matches each Service's local date in its time zone, both ends included", async () => {
            const f = await churchFixture();
            const alice = await f.member("Alice", [f.sound.id]);
            vi.setSystemTime(new Date("2028-05-20T12:00:00Z"));
            const at = (localDate: string, startTime: string, endTime: string) =>
                publishedService(f.admin, {
                    localDate,
                    startTime,
                    endTime,
                    schedules: [
                        {
                            ministryId: f.sound.id,
                            positions: [{ positionId: f.operator.id }],
                            assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                        },
                    ],
                });
            // 2028-06-01 00:30 and 2028-06-30 23:00 in São Paulo are 03:30 UTC that day and 02:00 UTC the next
            await at("2028-06-01", "00:30", "01:30");
            await at("2028-06-30", "23:00", "23:30");
            await at("2028-07-01", "00:30", "01:30");
            const pending = async (from: string, to: string) =>
                (await participationReport(f.admin, query({ from, to }))).rows[0]!.pendingOrNoResponse;

            expect(await pending("2028-06-01", "2028-06-30")).toBe(2);
            expect(await pending("2028-06-30", "2028-06-30")).toBe(1);
            expect(await pending("2028-07-01", "2028-07-01")).toBe(1);
        });

        it("accepts 366 days and refuses 367, or a period ending before it starts", async () => {
            const f = await churchFixture();

            await expect(participationReport(f.admin, query({ from: "2028-01-01", to: "2028-12-31" }))).resolves.toBeDefined();
            await expect(participationReport(f.admin, query({ from: "2028-01-01", to: "2029-01-01" }))).rejects.toMatchObject({
                status: 400,
                code: "REPORT_PERIOD_TOO_LONG",
            });
            await expect(participationReport(f.admin, query({ from: "2028-06-02", to: "2028-06-01" }))).rejects.toMatchObject({
                status: 400,
                code: "REPORT_PERIOD_INVALID",
            });
        });
    });

    describe("files", () => {
        it("serves xlsx by its media type and writes it in the viewer's language, the Church and period above the table", async () => {
            const f = await churchFixture();
            const alice = await f.member("Alice", [f.sound.id]);
            await publishedService(f.admin, {
                localDate: "2028-06-03",
                schedules: [
                    {
                        ministryId: f.sound.id,
                        positions: [{ positionId: f.operator.id }],
                        assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                    },
                ],
            });
            await db.user.update({ where: { id: f.admin.actor.userId }, data: { locale: "pt-BR" } });
            const format = reportFormat(f.admin, "text/csv;q=0.5, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
            const report = await participationReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }), format);

            expect(format).toBe("xlsx");
            const file = await participationFile(f.admin, report, "xlsx");

            expect(file.contentType).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
            expect(file.fileName).toBe(`participation-${f.church.slug}-2028-06-01-2028-06-30.xlsx`);
            const sheet = readXlsx(new Uint8Array(await new Response(file.body).arrayBuffer()));
            expect(sheet.rows.slice(0, 3).map(valuesOf)).toEqual([
                [f.church.name],
                ["Participação por pessoa"],
                ["Período: 1 de junho de 2028 a 30 de junho de 2028"],
            ]);
            expect(sheet.rows.slice(7).map(valuesOf)).toEqual([["Alice", null, 0, 0, 1, 0]]);
        });

        it("serves PDF by its media type, in the viewer's language with the Church in its header", async () => {
            const f = await churchFixture();
            const alice = await f.member("Alice", [f.sound.id]);
            await publishedService(f.admin, {
                localDate: "2028-06-03",
                schedules: [
                    {
                        ministryId: f.sound.id,
                        positions: [{ positionId: f.operator.id }],
                        assignments: [{ personId: alice.personId, positionId: f.operator.id }],
                    },
                ],
            });
            await db.user.update({ where: { id: f.admin.actor.userId }, data: { locale: "es-419" } });
            const format = reportFormat(f.admin, "application/pdf, text/csv;q=0.9");
            expect(format).toBe("pdf");
            const report = await participationReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }), format);

            const file = await participationFile(f.admin, report, "pdf");

            expect(file.contentType).toBe("application/pdf");
            expect(file.fileName).toBe(`participation-${f.church.slug}-2028-06-01-2028-06-30.pdf`);
            const [page] = (await readPdf(new Uint8Array(await new Response(file.body).arrayBuffer()))).pages;
            expect(page).toContain(f.church.name);
            expect(page).toContain("Participación por persona");
            expect(page).toContain("Alice 0 0 1 0");
            expect(page).toContain("Página 1 de 1");
        });
    });

    describe("audit and rate limit", () => {
        it("records report.generated with its filters as ids and enums, for the Instance administrator too", async () => {
            const f = await churchFixture();
            const instance = await instanceAdministrator();
            const instanceContext = await resolveChurchContext(instance.actor, { id: f.church.id });

            await participationReport(
                f.admin,
                query({ from: "2028-06-01", to: "2028-06-30", ministryId: f.sound.id, includeGuests: "false" }),
                "csv",
            );
            await participationReport(instanceContext, query({ from: "2028-07-01", to: "2028-07-31" }));

            const { data } = await listChurchAuditLogs(
                f.admin,
                listAuditLogsQuery.parse({ action: "report.generated", sort: "createdAt:asc" }),
            );
            expect(data.map(({ user, entity, metadata }) => ({ userId: user?.id, entity, metadata }))).toEqual([
                {
                    userId: f.admin.actor.userId,
                    entity: "report",
                    metadata: {
                        report: "participation",
                        format: "csv",
                        from: "2028-06-01",
                        to: "2028-06-30",
                        ministryIds: [f.sound.id],
                        includeGuests: false,
                    },
                },
                {
                    userId: instance.login.id,
                    entity: "report",
                    metadata: {
                        report: "participation",
                        format: "json",
                        from: "2028-07-01",
                        to: "2028-07-31",
                        ministryIds: [],
                        includeGuests: true,
                    },
                },
            ]);
        });

        it("refuses the 21st Report request of a login within a minute with 429", async () => {
            const f = await churchFixture();
            const june = query({ from: "2028-06-01", to: "2028-06-30" });
            for (let request = 0; request < 20; request += 1) await participationReport(f.admin, june);

            await expect(participationReport(f.admin, june)).rejects.toMatchObject({ status: 429, code: "TOO_MANY_REQUESTS" });
        });
    });
});
