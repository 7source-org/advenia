import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { deleteMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { removePerson } from "@/features/privacy/service";
import { changeServiceStatus } from "@/features/services/service";
import { acceptSwap, createSwap, refuseSwap, withdrawSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import { instanceAdministrator, linkLogin, publishedService, regularLogin } from "@test/db/factories";
import { reportsChurch } from "@test/db/reports";
import { swapHistoryQuery } from "./schemas";
import { swapHistoryFile, swapHistoryReport } from "./service";

// Swap history: every Swap or Handover request made in the period, whatever its outcome.

afterEach(() => vi.useRealTimers());

const query = (input: Record<string, unknown>) => swapHistoryQuery.parse(input);

/** The Reports Church with Alice, Bob and Carol in Sound, each assigned as Operator on their own Saturday of June 2028. */
async function swapsChurch() {
    const f = await reportsChurch();
    const [alice, bob, carol] = await Promise.all(["Alice", "Bob", "Carol"].map((name) => f.member(name, [f.sound.id])));
    const operatorOn = async (localDate: string, personId: string) => {
        const published = await publishedService(f.admin, {
            name: `Sabbath ${localDate}`,
            localDate,
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id }],
                    assignments: [{ personId, positionId: f.operator.id }],
                },
            ],
        });
        return { service: published.service, assignment: published.assignmentOf(f.sound.id, personId) };
    };
    const aliceOn = await operatorOn("2028-06-10", alice.personId);
    const bobOn = await operatorOn("2028-06-17", bob.personId);
    const carolOn = await operatorOn("2028-06-24", carol.personId);
    const swap = (from: typeof alice, own: typeof aliceOn, target: typeof bobOn, reason: string | null = null) =>
        createSwap(from.context, {
            kind: "swap",
            requesterAssignmentId: own.assignment.id,
            requesterSchedulePublishedAt: own.assignment.publishedAt,
            targetAssignmentId: target.assignment.id,
            targetSchedulePublishedAt: target.assignment.publishedAt,
            reason,
        });
    const handover = (from: typeof alice, own: typeof aliceOn, to: typeof bob, reason: string | null = null) =>
        createSwap(from.context, {
            kind: "handover",
            requesterAssignmentId: own.assignment.id,
            requesterSchedulePublishedAt: own.assignment.publishedAt,
            recipientPersonId: to.personId,
            reason,
        });
    return { ...f, alice, bob, carol, aliceOn, bobOn, carolOn, swap, handover };
}

const serviceOf = (on: { service: { id: string; name: string; localDate: string } }) => ({
    id: on.service.id,
    name: on.service.name,
    localDate: on.service.localDate,
    startTime: "09:00",
    endTime: "11:00",
    endsNextDay: false,
    timeZone: "America/Sao_Paulo",
});

describe("swapHistoryReport", () => {
    it("lists a request with who asked, who was asked, the Assignments involved, its dates, outcome and reason", async () => {
        const f = await swapsChurch();
        vi.setSystemTime(new Date("2028-06-02T13:00:00Z"));
        const swap = await f.swap(f.alice, f.aliceOn, f.bobOn, "Travelling");
        vi.setSystemTime(new Date("2028-06-03T15:30:00Z"));
        await acceptSwap(f.bob.context, swap.id);

        const report = await swapHistoryReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }));

        expect(report.rows).toEqual([
            {
                id: swap.id,
                kind: "swap",
                outcome: "accepted",
                voidReason: null,
                requestedAt: "2028-06-02T13:00:00.000Z",
                resolvedAt: "2028-06-03T15:30:00.000Z",
                ministry: { id: f.sound.id, name: "Sound", deleted: false },
                requester: {
                    person: { id: f.alice.personId, name: "Alice", guest: false, inactive: false },
                    removed: false,
                    awaitingConsent: false,
                },
                recipient: {
                    person: { id: f.bob.personId, name: "Bob", guest: false, inactive: false },
                    removed: false,
                    awaitingConsent: false,
                },
                requesterAssignment: { service: serviceOf(f.aliceOn), positionName: "Operator" },
                targetAssignment: { service: serviceOf(f.bobOn), positionName: "Operator" },
                reason: "Travelling",
            },
        ]);
        expect(report.filters).toEqual({
            from: "2028-06-01",
            to: "2028-06-30",
            includeGuests: true,
            ministries: [
                { id: f.music.id, name: "Music", deleted: false },
                { id: f.sound.id, name: "Sound", deleted: false },
            ],
            outcome: [],
            kind: [],
            sort: "requestedAt:desc",
        });
    });

    it("shows every outcome and both kinds by default, newest request first, and narrows them by outcome and kind", async () => {
        const f = await swapsChurch();
        vi.setSystemTime(new Date("2028-06-02T12:00:00Z"));
        const withdrawn = await f.handover(f.alice, f.aliceOn, f.bob);
        await withdrawSwap(f.alice.context, withdrawn.id);
        vi.setSystemTime(new Date("2028-06-03T12:00:00Z"));
        const refused = await f.swap(f.alice, f.aliceOn, f.bobOn);
        await refuseSwap(f.bob.context, refused.id);
        vi.setSystemTime(new Date("2028-06-04T12:00:00Z"));
        const pending = await f.handover(f.carol, f.carolOn, f.alice);

        const all = await swapHistoryReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }));
        expect(all.rows.map((row) => [row.id, row.kind, row.outcome, row.resolvedAt === null])).toEqual([
            [pending.id, "handover", "pending", true],
            [refused.id, "swap", "refused", false],
            [withdrawn.id, "handover", "withdrawn", false],
        ]);
        expect(all.rows.find(({ id }) => id === pending.id)?.targetAssignment).toBeNull();

        const narrowed = await swapHistoryReport(
            f.admin,
            query({ from: "2028-06-01", to: "2028-06-30", outcome: ["pending", "withdrawn"], kind: "handover" }),
        );
        expect(narrowed.rows.map(({ id }) => id)).toEqual([pending.id, withdrawn.id]);
        expect(narrowed.filters).toMatchObject({ outcome: ["pending", "withdrawn"], kind: ["handover"] });
        const swapsOnly = await swapHistoryReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30", kind: "swap" }));
        expect(swapsOnly.rows.map(({ id }) => id)).toEqual([refused.id]);
    });

    it("filters by the date the request was made in the Church's time zone, both ends included", async () => {
        const f = await swapsChurch();
        // 2028-06-01 02:59 in São Paulo (UTC-3): still May 31 there
        vi.setSystemTime(new Date("2028-06-01T02:59:00Z"));
        const may = await f.handover(f.alice, f.aliceOn, f.bob);
        await withdrawSwap(f.alice.context, may.id);
        vi.setSystemTime(new Date("2028-06-01T03:00:00Z"));
        const firstOfJune = await f.handover(f.alice, f.aliceOn, f.bob);
        await withdrawSwap(f.alice.context, firstOfJune.id);
        const later = await publishedService(f.admin, {
            localDate: "2028-07-15",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id }],
                    assignments: [{ personId: f.carol.personId, positionId: f.operator.id }],
                },
            ],
        });
        const carolLater = later.assignmentOf(f.sound.id, f.carol.personId);
        // 2028-07-01 02:30 UTC is still June 30 in São Paulo
        vi.setSystemTime(new Date("2028-07-01T02:30:00Z"));
        const lastOfJune = await f.handover(f.carol, { service: later.service, assignment: carolLater }, f.alice);
        await withdrawSwap(f.carol.context, lastOfJune.id);
        vi.setSystemTime(new Date("2028-07-01T03:00:00Z"));
        const july = await f.handover(f.carol, { service: later.service, assignment: carolLater }, f.bob);

        const june = await swapHistoryReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }));
        expect(june.rows.map(({ id }) => id)).toEqual([lastOfJune.id, firstOfJune.id]);
        // The Service's own date is a column, not the filter
        const julyReport = await swapHistoryReport(f.admin, query({ from: "2028-07-01", to: "2028-07-31" }));
        expect(julyReport.rows.map(({ id, requesterAssignment }) => [id, requesterAssignment.service.localDate])).toEqual([
            [july.id, "2028-07-15"],
        ]);
    });

    it("shows why a request is Void, and a deleted Ministry's requests marked Deleted", async () => {
        const f = await swapsChurch();
        const cancelled = await f.handover(f.alice, f.aliceOn, f.bob);
        await changeServiceStatus(f.admin, f.aliceOn.service.id, "cancel");
        vi.setSystemTime(new Date("2028-06-02T12:00:00Z"));
        const ministryGone = await f.handover(f.bob, f.bobOn, f.carol);
        // Once its Services are past (voiding what was still Pending), the Ministry can be deleted
        vi.setSystemTime(new Date("2028-06-30T12:00:00Z"));
        await deleteMinistry(f.admin, f.sound.id);

        const report = await swapHistoryReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }));

        expect(report.rows.map(({ id, outcome, voidReason, ministry }) => ({ id, outcome, voidReason, ministry }))).toEqual([
            {
                id: ministryGone.id,
                outcome: "void",
                voidReason: "serviceStarted",
                ministry: { id: f.sound.id, name: "Sound", deleted: true },
            },
            {
                id: cancelled.id,
                outcome: "void",
                voidReason: "serviceCancelled",
                ministry: { id: f.sound.id, name: "Sound", deleted: true },
            },
        ]);
        const voided = await swapHistoryReport(
            f.admin,
            query({ from: "2028-06-01", to: "2028-06-30", outcome: "void", ministryId: f.sound.id }),
        );
        expect(voided.rows).toHaveLength(2);
    });

    it("gives a leader the requests of the Ministries they lead only, with reasons", async () => {
        const f = await swapsChurch();
        const dave = await f.member("Dave", [f.music.id]);
        const erin = await f.member("Erin", [f.music.id]);
        const music = await publishedService(f.admin, {
            localDate: "2028-06-10",
            schedules: [
                {
                    ministryId: f.music.id,
                    positions: [{ positionId: f.singer }],
                    assignments: [{ personId: dave.personId, positionId: f.singer }],
                },
            ],
        });
        const daveSings = music.assignmentOf(f.music.id, dave.personId);
        vi.setSystemTime(new Date("2028-06-02T12:00:00Z"));
        const musicHandover = await createSwap(dave.context, {
            kind: "handover",
            requesterAssignmentId: daveSings.id,
            requesterSchedulePublishedAt: daveSings.publishedAt,
            recipientPersonId: erin.personId,
            reason: "Hoarse",
        });
        vi.setSystemTime(new Date("2028-06-03T12:00:00Z"));
        const soundHandover = await f.handover(f.alice, f.aliceOn, f.bob, "Away");
        const leader = await regularLogin({ name: "Leader" });
        await linkLogin(leader.login, f.church);
        await nameMinistryLeader(f.admin, f.music.id, { personId: leader.login.personId });
        const leaderContext = await resolveChurchContext(leader.actor, { id: f.church.id });

        const report = await swapHistoryReport(leaderContext, query({ from: "2028-06-01", to: "2028-06-30" }));

        expect(
            report.rows.map(({ id, reason, requesterAssignment }) => ({ id, reason, positionName: requesterAssignment.positionName })),
        ).toEqual([{ id: musicHandover.id, reason: "Hoarse", positionName: null }]);
        await expect(
            swapHistoryReport(leaderContext, query({ from: "2028-06-01", to: "2028-06-30", ministryId: f.sound.id })),
        ).rejects.toMatchObject({
            status: 404,
            code: "MINISTRY_NOT_FOUND",
        });
        const admin = await swapHistoryReport(f.admin, query({ from: "2028-06-01", to: "2028-06-30" }));
        expect(admin.rows.map(({ id, reason }) => [id, reason])).toEqual([
            [soundHandover.id, "Away"],
            [musicHandover.id, "Hoarse"],
        ]);
    });

    it("keeps reasons from the Instance administrator, in JSON and in files, and shows them people awaiting Consent as such", async () => {
        const f = await swapsChurch();
        const handover = await f.handover(f.alice, f.aliceOn, f.bob, "Away");
        await updateChurch(f.admin.actor, f.church.id, { requireConsent: true });
        await db.link.updateMany({ where: { personId: f.alice.personId, churchId: f.church.id }, data: { consentState: "given" } });
        const instance = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instance.actor, { id: f.church.id });
        const admin = await resolveChurchContext(f.admin.actor, { id: f.church.id });
        const june = query({ from: "2028-06-01", to: "2028-06-30" });

        const forInstance = await swapHistoryReport(instanceContext, june);
        expect(forInstance.rows).toHaveLength(1);
        expect(forInstance.rows[0]).not.toHaveProperty("reason");
        expect([forInstance.rows[0]!.requester, forInstance.rows[0]!.recipient]).toEqual([
            { person: { id: f.alice.personId, name: "Alice", guest: false, inactive: false }, removed: false, awaitingConsent: false },
            { person: null, removed: false, awaitingConsent: true },
        ]);
        const csv = await new Response((await swapHistoryFile(instanceContext, forInstance, "csv")).body).text();
        expect(csv).not.toContain("Away");
        expect(csv).not.toContain("Bob");

        const forAdmin = await swapHistoryReport(admin, june);
        expect(forAdmin.rows[0]).toMatchObject({
            id: handover.id,
            reason: "Away",
            recipient: { person: { name: "Bob" }, awaitingConsent: false },
        });
        expect(await new Response((await swapHistoryFile(admin, forAdmin, "csv")).body).text()).toContain("Away");
    });

    it("shows a removed party as Removed person, marks Guests and inactive people, and leaves out requests with a Guest on request", async () => {
        const f = await swapsChurch();
        const toBob = await f.handover(f.alice, f.aliceOn, f.bob, "Away");
        await withdrawSwap(f.alice.context, toBob.id);
        const toCarol = await f.handover(f.alice, f.aliceOn, f.carol);
        await withdrawSwap(f.alice.context, toCarol.id);
        const fromCarol = await f.handover(f.carol, f.carolOn, f.alice);
        await removePerson(f.admin, f.bob.personId, { confirmation: "Bob" });
        await db.link.updateMany({ where: { personId: f.carol.personId, churchId: f.church.id }, data: { guest: true, active: false } });
        const june = { from: "2028-06-01", to: "2028-06-30" };

        const report = await swapHistoryReport(f.admin, query(june));

        const parties = Object.fromEntries(report.rows.map((row) => [row.id, [row.requester, row.recipient, row.reason]]));
        expect(parties[toBob.id]).toEqual([
            { person: { id: f.alice.personId, name: "Alice", guest: false, inactive: false }, removed: false, awaitingConsent: false },
            { person: null, removed: true, awaitingConsent: false },
            // Removal erases the reason
            null,
        ]);
        expect(parties[fromCarol.id]?.[0]).toEqual({
            person: { id: f.carol.personId, name: "Carol", guest: true, inactive: true },
            removed: false,
            awaitingConsent: false,
        });
        const withoutGuests = await swapHistoryReport(f.admin, query({ ...june, includeGuests: "false" }));
        expect(withoutGuests.rows.map(({ id }) => id)).toEqual([toBob.id]);
    });

    it("sorts by any column, ties newest first, and records report.generated with its outcome and kind filters", async () => {
        const f = await swapsChurch();
        vi.setSystemTime(new Date("2028-06-02T12:00:00Z"));
        const fromCarol = await f.handover(f.carol, f.carolOn, f.bob);
        vi.setSystemTime(new Date("2028-06-03T12:00:00Z"));
        const fromAlice = await f.swap(f.alice, f.aliceOn, f.bobOn);
        await refuseSwap(f.bob.context, fromAlice.id);
        const june = { from: "2028-06-01", to: "2028-06-30" };
        const order = async (sort: string) => (await swapHistoryReport(f.admin, query({ ...june, sort }))).rows.map(({ id }) => id);

        expect(await order("requestedAt:asc")).toEqual([fromCarol.id, fromAlice.id]);
        expect(await order("requester:asc")).toEqual([fromAlice.id, fromCarol.id]);
        expect(await order("serviceDate:desc")).toEqual([fromCarol.id, fromAlice.id]);
        expect(await order("outcome:asc")).toEqual([fromCarol.id, fromAlice.id]);
        // Still Pending: not answered yet, last either way
        expect(await order("resolvedAt:desc")).toEqual([fromAlice.id, fromCarol.id]);
        expect(await order("recipient:asc")).toEqual([fromAlice.id, fromCarol.id]);

        await swapHistoryReport(f.admin, query({ ...june, outcome: ["void", "refused"], kind: "swap" }), "csv");
        const { data } = await listChurchAuditLogs(f.admin, listAuditLogsQuery.parse({ action: "report.generated" }));
        expect(data.find(({ metadata }) => (metadata as { format?: string }).format === "csv")?.metadata).toEqual({
            report: "swaps",
            format: "csv",
            from: "2028-06-01",
            to: "2028-06-30",
            ministryIds: [],
            includeGuests: true,
            outcome: ["void", "refused"],
            kind: ["swap"],
        });
    });
});
