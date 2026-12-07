import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, deleteMinistry, removeMinistryPerson } from "@/features/ministries/service";
import { myNotificationsQuery } from "@/features/notifications/schemas";
import { listMyNotifications, runDueNotifications } from "@/features/notifications/service";
import { createPosition } from "@/features/positions/service";
import { confirmResponseLink, declineResponseLink } from "@/features/response-links/service";
import { responseLinkToken } from "@/features/response-links/token";
import {
    addAssignment,
    getSchedule,
    moveAssignment,
    publishSchedule,
    removeAssignment,
    removeSchedule,
    respondToAssignment,
} from "@/features/schedules/service";
import { localHour } from "@/features/services/local-time";
import {
    changeServiceStatus,
    createService,
    reconcileChurchServiceTimeZoneRules,
    resolveServiceTime,
    updateService,
} from "@/features/services/service";
import { db } from "@/lib/db";
import { jobDefinitions } from "@/lib/jobs/definitions";
import { administeredChurch, deactivateChurchRow, linkLogin, regularLogin } from "@test/db/factories";
import { listSwapsQuery } from "./schemas";
import { acceptSwap, createSwap, expireStartedSwaps, getSwap, getSwapOptions, listSwaps, refuseSwap, withdrawSwap } from "./service";

afterEach(() => {
    vi.useRealTimers();
});

async function setupFixture() {
    const { church, context: adminCtx } = await administeredChurch();
    await updateChurch(adminCtx.actor, church.id, { requireConsent: false });
    const admin = await resolveChurchContext(adminCtx.actor, { id: church.id });
    const sound = await createMinistry(admin, { name: "Sound", icon: "audio-lines", description: null });
    const operator = await createPosition(admin, sound.id, { name: "Operator", defaultCoverage: 1 });
    const projection = await createPosition(admin, sound.id, { name: "Projection", defaultCoverage: 1 });

    const alice = await regularLogin({ name: "Alice" });
    const bob = await regularLogin({ name: "Bob" });
    const carol = await regularLogin({ name: "Carol" });

    const aliceLink = await linkLogin(alice.login, church);
    const bobLink = await linkLogin(bob.login, church);
    const carolLink = await linkLogin(carol.login, church);

    await addMinistryPerson(admin, sound.id, { personId: alice.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: bob.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: carol.login.personId });

    const service1 = await createService(admin, {
        name: "Sabbath morning 1",
        localDate: "2028-06-03",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }, { positionId: projection.id }] }],
    });
    const service2 = await createService(admin, {
        name: "Sabbath morning 2",
        localDate: "2028-06-10",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }, { positionId: projection.id }] }],
    });

    await addAssignment(
        admin,
        { serviceId: service1.id, ministryId: sound.id },
        { personId: alice.login.personId, positionId: operator.id },
    );
    const schedule1 = await publishSchedule(admin, { serviceId: service1.id, ministryId: sound.id });
    await addAssignment(
        admin,
        { serviceId: service2.id, ministryId: sound.id },
        { personId: bob.login.personId, positionId: projection.id },
    );
    const schedule2 = await publishSchedule(admin, { serviceId: service2.id, ministryId: sound.id });

    const aliceAssignment = schedule1.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;
    const bobAssignment = schedule2.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === bob.login.personId)!;

    const aliceCtx = await resolveChurchContext(alice.actor, { id: church.id });
    const bobCtx = await resolveChurchContext(bob.actor, { id: church.id });
    const carolCtx = await resolveChurchContext(carol.actor, { id: church.id });

    return {
        church,
        admin,
        sound,
        operator,
        projection,
        service1,
        service2,
        schedule1,
        schedule2,
        alice,
        bob,
        carol,
        aliceLink,
        bobLink,
        carolLink,
        aliceCtx,
        bobCtx,
        carolCtx,
        aliceAssignment,
        bobAssignment,
    };
}

async function voidNotificationsOf(actor: Parameters<typeof listMyNotifications>[0], requestId: string) {
    const { data } = await listMyNotifications(actor, myNotificationsQuery.parse({ pageSize: 50 }));
    return data.filter((n) => n.kind === "swapVoided" && n.swap?.requestId === requestId);
}

describe("Automatic Void — Schedule and Assignment operational changes", () => {
    it("voids Pending requests on removeAssignment (assignmentRemoved) and moveAssignment (positionChanged), notifying both parties", async () => {
        const f = await setupFixture();
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });

        await removeAssignment(f.admin, { serviceId: f.service1.id, ministryId: f.sound.id }, f.aliceAssignment.id);

        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({
            status: "void",
            voidReason: "assignmentRemoved",
            resolvedAt: expect.any(Date),
        });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "assignmentRemoved" } },
        ]);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "assignmentRemoved" } },
        ]);

        // Recreate Assignment and test moveAssignment -> positionChanged
        const s1WithAlice = await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.sound.id },
            { personId: f.alice.login.personId, positionId: f.operator.id },
        );
        const aliceA2 = s1WithAlice.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === f.alice.login.personId)!;
        const handover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: aliceA2.id,
            requesterSchedulePublishedAt: s1WithAlice.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });

        await moveAssignment(f.admin, { serviceId: f.service1.id, ministryId: f.sound.id }, aliceA2.id, { positionId: f.projection.id });

        expect(await getSwap(f.aliceCtx, handover.id)).toMatchObject({ status: "void", voidReason: "positionChanged" });
        expect(await voidNotificationsOf(f.alice.actor, handover.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handover.id, voidReason: "positionChanged" } },
        ]);
        expect(await voidNotificationsOf(f.carol.actor, handover.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handover.id, voidReason: "positionChanged" } },
        ]);

        // Moving an unrelated Assignment of the recipient into the incoming (scheduleId, positionId) voids with positionAlreadyFilled
        const s1WithCarol = await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.sound.id },
            { personId: f.carol.login.personId, positionId: f.operator.id },
        );
        const carolOnOp = s1WithCarol.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === f.carol.login.personId)!;
        const handoverToCarol = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: aliceA2.id,
            requesterSchedulePublishedAt: s1WithCarol.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await moveAssignment(f.admin, { serviceId: f.service1.id, ministryId: f.sound.id }, carolOnOp.id, {
            positionId: f.projection.id,
        });
        expect(await getSwap(f.aliceCtx, handoverToCarol.id)).toMatchObject({ status: "void", voidReason: "positionAlreadyFilled" });
        expect(await voidNotificationsOf(f.alice.actor, handoverToCarol.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handoverToCarol.id, voidReason: "positionAlreadyFilled" } },
        ]);
        expect(await voidNotificationsOf(f.carol.actor, handoverToCarol.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handoverToCarol.id, voidReason: "positionAlreadyFilled" } },
        ]);
    });

    it("preserves pending on confirm and voids on decline (app and Response link) notifying only the non-causing party", async () => {
        const f = await setupFixture();
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });

        // Confirming via app preserves pending
        await respondToAssignment(f.aliceCtx, { serviceId: f.service1.id, ministryId: f.sound.id }, f.aliceAssignment.id, {
            response: "confirm",
            publishedAt: f.schedule1.publishedAt!.toISOString(),
        });
        expect((await getSwap(f.aliceCtx, swap.id)).status).toBe("pending");

        // Confirming via Response link (minted by dispatching Bob's Schedule Notification) also preserves pending
        await runDueNotifications(new Date(Date.now() + 15 * 60_000));
        const bobLinkRow = await db.responseLink.findFirstOrThrow({
            where: { personId: f.bob.login.personId, assignmentId: f.bobAssignment.id },
            select: { id: true },
        });
        await confirmResponseLink(null, responseLinkToken(bobLinkRow.id), {});
        expect((await getSwap(f.bobCtx, swap.id)).status).toBe("pending");

        // Declining via app -> assignmentDeclined, notifies ONLY Bob (not Alice who declined)
        await respondToAssignment(f.aliceCtx, { serviceId: f.service1.id, ministryId: f.sound.id }, f.aliceAssignment.id, {
            response: "decline",
            publishedAt: f.schedule1.publishedAt!.toISOString(),
        });
        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({ status: "void", voidReason: "assignmentDeclined" });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toHaveLength(0);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "assignmentDeclined" } },
        ]);

        // Declining via Response link -> assignmentDeclined, notifies ONLY Carol (not Bob who declined)
        const handover = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: f.bobAssignment.id,
            requesterSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await declineResponseLink(null, responseLinkToken(bobLinkRow.id), {});
        expect(await getSwap(f.bobCtx, handover.id)).toMatchObject({ status: "void", voidReason: "assignmentDeclined" });
        expect(await voidNotificationsOf(f.bob.actor, handover.id)).toHaveLength(0);
        expect(await voidNotificationsOf(f.carol.actor, handover.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handover.id, voidReason: "assignmentDeclined" } },
        ]);
    });

    it("voids Pending requests on removeSchedule (scheduleRemoved) and on direct addAssignment collision (positionAlreadyFilled), notifying both parties", async () => {
        const f = await setupFixture();
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });

        // Direct leader addAssignment placing Alice into Bob's incoming (schedule2, projection) -> positionAlreadyFilled
        await addAssignment(
            f.admin,
            { serviceId: f.service2.id, ministryId: f.sound.id },
            { personId: f.alice.login.personId, positionId: f.projection.id },
        );
        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({ status: "void", voidReason: "positionAlreadyFilled" });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "positionAlreadyFilled" } },
        ]);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "positionAlreadyFilled" } },
        ]);

        // Direct leader addAssignment placing Handover recipient Carol into (schedule1, operator) -> positionAlreadyFilled
        const handover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.sound.id },
            { personId: f.carol.login.personId, positionId: f.operator.id },
        );
        expect(await getSwap(f.aliceCtx, handover.id)).toMatchObject({ status: "void", voidReason: "positionAlreadyFilled" });
        expect(await voidNotificationsOf(f.alice.actor, handover.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.carol.actor, handover.id)).toHaveLength(1);

        // Removing an involved Schedule -> scheduleRemoved, notifies both parties alongside Schedule removal
        const handover2 = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: f.bobAssignment.id,
            requesterSchedulePublishedAt: (
                await getSchedule(f.admin, { serviceId: f.service2.id, ministryId: f.sound.id })
            ).publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await removeSchedule(f.admin, { serviceId: f.service2.id, ministryId: f.sound.id });
        expect(await getSwap(f.bobCtx, handover2.id)).toMatchObject({ status: "void", voidReason: "scheduleRemoved" });
        expect(await voidNotificationsOf(f.bob.actor, handover2.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handover2.id, voidReason: "scheduleRemoved" } },
        ]);
        expect(await voidNotificationsOf(f.carol.actor, handover2.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handover2.id, voidReason: "scheduleRemoved" } },
        ]);
    });
});

describe("Automatic Void — Service changes and time zone rules", () => {
    it("voids on Service cancellation (serviceCancelled) and local reschedule (serviceRescheduled), while preserving on pure zone-rule updates and unchanged time-zone resolution", async () => {
        const f = await setupFixture();

        // 1. Pure IANA time zone rule update keeping local date/hours unchanged preserves pending
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });
        await reconcileChurchServiceTimeZoneRules(
            f.church.id,
            {
                version: "9998a",
                resolve: (date, time, zone) => {
                    const hour = localHour(date, time, zone);
                    return { ...hour, instant: hour.instant && new Date(hour.instant.getTime() + 3_600_000) };
                },
            },
            { id: f.service1.id },
        );
        expect((await getSwap(f.aliceCtx, swap.id)).status).toBe("pending");

        // 2. Entering time zone review (repeated hour) and resolving with unchanged local hours (offset) preserves pending
        await reconcileChurchServiceTimeZoneRules(
            f.church.id,
            {
                version: "9998b",
                resolve: (date, time, zone) =>
                    time === "09:00" ? { date, time, instant: null, offsets: ["-03:00", "-02:00"] } : localHour(date, time, zone),
            },
            { id: f.service1.id },
        );
        expect((await getSwap(f.aliceCtx, swap.id)).status).toBe("pending");
        await resolveServiceTime(f.admin, f.service1.id, { start: { kind: "offset", offset: "-03:00" } });
        expect((await getSwap(f.aliceCtx, swap.id)).status).toBe("pending");

        // 3. Entering time zone review (skipped hour) and resolving with changed local hours (time) -> serviceRescheduled
        await reconcileChurchServiceTimeZoneRules(
            f.church.id,
            {
                version: "9998c",
                resolve: (date, time, zone) =>
                    time === "09:00" ? { date, time, instant: null, offsets: [] } : localHour(date, time, zone),
            },
            { id: f.service1.id },
        );
        expect((await getSwap(f.aliceCtx, swap.id)).status).toBe("pending");
        await resolveServiceTime(f.admin, f.service1.id, { start: { kind: "time", time: "09:30" } });
        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({ status: "void", voidReason: "serviceRescheduled" });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "serviceRescheduled" } },
        ]);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "serviceRescheduled" } },
        ]);

        // 4. Direct local reschedule via updateService -> serviceRescheduled
        const s1Refreshed = await getSchedule(f.admin, { serviceId: f.service1.id, ministryId: f.sound.id });
        const handover1 = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: s1Refreshed.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        // Renaming only does NOT void
        await updateService(f.admin, f.service1.id, { name: "Sabbath morning renamed" });
        expect((await getSwap(f.aliceCtx, handover1.id)).status).toBe("pending");

        // Changing startTime DOES void
        await updateService(f.admin, f.service1.id, { startTime: "10:00", endTime: "12:00" });
        expect(await getSwap(f.aliceCtx, handover1.id)).toMatchObject({ status: "void", voidReason: "serviceRescheduled" });
        expect(await voidNotificationsOf(f.alice.actor, handover1.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.carol.actor, handover1.id)).toHaveLength(1);

        // 5. Cancelling a Service -> serviceCancelled (and reopening as Draft has no Pending requests)
        const s2Current = await getSchedule(f.admin, { serviceId: f.service2.id, ministryId: f.sound.id });
        const handover2 = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: f.bobAssignment.id,
            requesterSchedulePublishedAt: s2Current.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await changeServiceStatus(f.admin, f.service2.id, "cancel");
        expect(await getSwap(f.bobCtx, handover2.id)).toMatchObject({ status: "void", voidReason: "serviceCancelled" });
        expect(await voidNotificationsOf(f.bob.actor, handover2.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handover2.id, voidReason: "serviceCancelled" } },
        ]);
        expect(await voidNotificationsOf(f.carol.actor, handover2.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: handover2.id, voidReason: "serviceCancelled" } },
        ]);
        await changeServiceStatus(f.admin, f.service2.id, "reopen");
        const remainingPending = await db.swapRequest.count({ where: { churchId: f.church.id, status: "pending" } });
        expect(remainingPending).toBe(0);
    });
});

describe("Automatic Void — Ministry deletion and MinistryPerson departures", () => {
    it("voids Handover when recipient leaves (notifying requester only) or is removed (notifying both), preserves Swap/Handover-requester departures, and voids on Ministry deletion", async () => {
        const f = await setupFixture();

        // 1. Handover recipient leaves MinistryPerson -> participantUnavailable, notifies ONLY requester (Alice)
        const hLeave = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await removeMinistryPerson(f.carolCtx, f.sound.id, f.carol.login.personId);
        expect(await getSwap(f.aliceCtx, hLeave.id)).toMatchObject({ status: "void", voidReason: "participantUnavailable" });
        expect(await voidNotificationsOf(f.alice.actor, hLeave.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: hLeave.id, voidReason: "participantUnavailable" } },
        ]);
        expect(await voidNotificationsOf(f.carol.actor, hLeave.id)).toHaveLength(0);

        // 2. Handover recipient removed by admin -> participantUnavailable, notifies BOTH Alice and Carol
        await addMinistryPerson(f.admin, f.sound.id, { personId: f.carol.login.personId });
        const hRemove = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await removeMinistryPerson(f.admin, f.sound.id, f.carol.login.personId);
        expect(await getSwap(f.aliceCtx, hRemove.id)).toMatchObject({ status: "void", voidReason: "participantUnavailable" });
        expect(await voidNotificationsOf(f.alice.actor, hRemove.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: hRemove.id, voidReason: "participantUnavailable" } },
        ]);
        expect(await voidNotificationsOf(f.carol.actor, hRemove.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: hRemove.id, voidReason: "participantUnavailable" } },
        ]);

        // 3. Handover requester leaving MinistryPerson preserves pending
        await addMinistryPerson(f.admin, f.sound.id, { personId: f.carol.login.personId });
        const hReqLeave = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await removeMinistryPerson(f.aliceCtx, f.sound.id, f.alice.login.personId);
        expect((await getSwap(f.aliceCtx, hReqLeave.id)).status).toBe("pending");
        await withdrawSwap(f.aliceCtx, hReqLeave.id);

        // 4. Swap party (requester or recipient) leaving/removed from MinistryPerson preserves pending
        await addMinistryPerson(f.admin, f.sound.id, { personId: f.alice.login.personId });
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });
        await removeMinistryPerson(f.aliceCtx, f.sound.id, f.alice.login.personId);
        await removeMinistryPerson(f.admin, f.sound.id, f.bob.login.personId);
        expect((await getSwap(f.aliceCtx, swap.id)).status).toBe("pending");

        // 5. Logically deleting the Ministry voids remaining Pending requests with ministryDeleted (notifies both parties)
        // Clear future ServicePosition rows so deleteMinistry passes the plan-reference check while keeping the Pending Swap intact.
        await db.servicePosition.updateMany({ where: { ministryId: f.sound.id }, data: { deletedAt: new Date() } });
        await deleteMinistry(f.admin, f.sound.id);
        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({ status: "void", voidReason: "ministryDeleted" });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "ministryDeleted" } },
        ]);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toMatchObject([
            { kind: "swapVoided", swap: { requestId: swap.id, voidReason: "ministryDeleted" } },
        ]);
    });
});

describe("Automatic Void — Service-start expiry (lazy and periodic job)", () => {
    it("registers the periodic swaps.expire job and expires started requests quietly via lazy read/write and job, including in deactivated Churches", async () => {
        expect(jobDefinitions["swaps.expire"]).toBeDefined();
        expect(jobDefinitions["swaps.expire"].schedule).toBeTruthy();

        const f = await setupFixture();
        // Service 1 is 2028-06-03 09:00 America/Sao_Paulo = 2028-06-03T12:00:00Z
        // Service 2 is 2028-06-10 09:00 America/Sao_Paulo = 2028-06-10T12:00:00Z
        const swapRead = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });

        // Second church (deactivated) with a Pending Handover whose Service starts at the same time
        const f2 = await setupFixture();
        const deactivatedHandover = await createSwap(f2.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f2.aliceAssignment.id,
            requesterSchedulePublishedAt: f2.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f2.carol.login.personId,
            reason: null,
        });
        await deactivateChurchRow(f2.church);

        // Advance clock to Service 1 start: 2028-06-03T12:00:00Z (Service 2 is still in the future)
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2028-06-03T12:00:00Z"));

        // 1. Lazy expiry on read (listSwaps) voids swapRead quietly with serviceStarted
        const listed = await listSwaps(f.aliceCtx, listSwapsQuery.parse({}));
        expect(listed.data.find((r) => r.id === swapRead.id)).toMatchObject({
            status: "void",
            voidReason: "serviceStarted",
            resolvedAt: new Date("2028-06-03T12:00:00Z"),
        });
        expect(await voidNotificationsOf(f.alice.actor, swapRead.id)).toHaveLength(0);
        expect(await voidNotificationsOf(f.bob.actor, swapRead.id)).toHaveLength(0);
        expect(await db.auditLog.count({ where: { churchId: f.church.id, action: "swap.void", entityId: swapRead.id } })).toBe(0);

        // Bob's future Assignment (Service 2) is now freed for a new Handover!
        const opts = await getSwapOptions(f.bobCtx, { assignmentId: f.bobAssignment.id });
        expect(opts.blocker).toBeNull();
        const futureHandover = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: f.bobAssignment.id,
            requesterSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });

        // 2. Periodic background job expires Pending requests in deactivated Churches too (zero Notifications / audit)
        const expiredCount = await expireStartedSwaps();
        expect(expiredCount).toBe(1);
        const expiredRow = await db.swapRequest.findUniqueOrThrow({
            where: { id: deactivatedHandover.id },
            select: { status: true, voidReason: true, resolvedAt: true },
        });
        expect(expiredRow).toEqual({
            status: "void",
            voidReason: "serviceStarted",
            resolvedAt: new Date("2028-06-03T12:00:00Z"),
        });
        expect(await voidNotificationsOf(f2.alice.actor, deactivatedHandover.id)).toHaveLength(0);
        expect(await voidNotificationsOf(f2.carol.actor, deactivatedHandover.id)).toHaveLength(0);
        expect(await db.auditLog.count({ where: { churchId: f2.church.id, action: "swap.void" } })).toBe(0);

        // 3. Lazy expiry on write (acceptSwap / refuseSwap) commits serviceStarted even though the write rejects with 409
        vi.setSystemTime(new Date("2028-06-10T12:00:00Z"));
        await expect(acceptSwap(f.carolCtx, futureHandover.id)).rejects.toMatchObject({ status: 409, code: "SWAP_NOT_PENDING" });
        expect(await getSwap(f.bobCtx, futureHandover.id)).toMatchObject({
            status: "void",
            voidReason: "serviceStarted",
        });
        expect(await voidNotificationsOf(f.bob.actor, futureHandover.id)).toHaveLength(0);
        expect(await voidNotificationsOf(f.carol.actor, futureHandover.id)).toHaveLength(0);

        // 4. Declining an Assignment AFTER the Service started (before endsAt) expires silently as serviceStarted (no assignmentDeclined Notification)
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const service3 = await createService(f.admin, {
            name: "Sabbath evening",
            localDate: "2028-06-17",
            startTime: "18:00",
            endTime: "20:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        await addAssignment(
            f.admin,
            { serviceId: service3.id, ministryId: f.sound.id },
            { personId: f.alice.login.personId, positionId: f.operator.id },
        );
        const s3 = await publishSchedule(f.admin, { serviceId: service3.id, ministryId: f.sound.id });
        const s3Assign = s3.positions.flatMap((p) => p.assignments)[0]!;
        const lateHandover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: s3Assign.id,
            requesterSchedulePublishedAt: s3.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        // Advance into the middle of Service 3 (18:30 local = 21:30Z, after startsAt 21:00Z and before endsAt 23:00Z)
        vi.setSystemTime(new Date("2028-06-17T21:30:00Z"));
        await respondToAssignment(f.aliceCtx, { serviceId: service3.id, ministryId: f.sound.id }, s3Assign.id, {
            response: "decline",
            publishedAt: s3.publishedAt!.toISOString(),
        });
        expect(await getSwap(f.aliceCtx, lateHandover.id)).toMatchObject({ status: "void", voidReason: "serviceStarted" });
        expect(await voidNotificationsOf(f.alice.actor, lateHandover.id)).toHaveLength(0);
        expect(await voidNotificationsOf(f.carol.actor, lateHandover.id)).toHaveLength(0);
        expect(await refuseSwap(f.carolCtx, lateHandover.id).catch((e) => e)).toMatchObject({ status: 409, code: "SWAP_NOT_PENDING" });
    });
});
