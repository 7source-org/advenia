import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import {
    addMinistryPerson,
    createMinistry,
    nameMinistryLeader,
    removeMinistryPerson,
    updateMinistryPersonPositions,
} from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { getResponseLink } from "@/features/response-links/service";
import { responseLinkToken } from "@/features/response-links/token";
import { addAssignment, getSchedule, publishSchedule, respondToAssignment } from "@/features/schedules/service";
import { localHour } from "@/features/services/local-time";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService, reconcileChurchServiceTimeZoneRules, updateService } from "@/features/services/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { db } from "@/lib/db";
import {
    administeredChurch,
    apiKeyActorFor,
    deactivateChurchRow,
    deactivateLink,
    linkLogin,
    personWithoutLogin,
    regularLogin,
    unavailabilityRow,
} from "@test/db/factories";
import { listSwapsQuery } from "./schemas";
import { acceptSwap, createSwap, getSwap, getSwapOptions, listSwaps, refuseSwap, withdrawSwap } from "./service";

afterEach(() => {
    vi.useRealTimers();
});

async function giveConsent(linkId: string) {
    await db.link.update({
        where: { id: linkId },
        data: { consentState: "given", consentDate: new Date("2028-01-01T00:00:00Z"), consentVersion: 1 },
    });
}

async function setupSwapFixture({ requireConsent = false } = {}) {
    const { church, context: adminCtx } = await administeredChurch();
    if (!requireConsent) {
        await updateChurch(adminCtx.actor, church.id, { requireConsent: false });
    }
    const admin = await resolveChurchContext(adminCtx.actor, { id: church.id });
    const sound = await createMinistry(admin, { name: "Sound", icon: "audio-lines", description: null });
    const music = await createMinistry(admin, { name: "Music", icon: "users", description: null });
    const operator = await createPosition(admin, sound.id, { name: "Operator", defaultCoverage: 1 });
    const projection = await createPosition(admin, sound.id, { name: "Projection", defaultCoverage: 1 });

    const alice = await regularLogin({ name: "Alice" });
    const bob = await regularLogin({ name: "Bob" });
    const carol = await regularLogin({ name: "Carol" });
    const dave = await regularLogin({ name: "Dave" });

    const aliceLink = await linkLogin(alice.login, church);
    const bobLink = await linkLogin(bob.login, church);
    const carolLink = await linkLogin(carol.login, church);
    const daveLink = await linkLogin(dave.login, church);

    if (requireConsent) {
        await Promise.all([giveConsent(aliceLink.id), giveConsent(bobLink.id), giveConsent(carolLink.id)]);
    }

    await addMinistryPerson(admin, sound.id, { personId: alice.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: carol.login.personId });

    const service1 = await createService(admin, {
        name: "Sabbath morning 1",
        localDate: "2028-06-03",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [
            { ministryId: sound.id, positions: [{ positionId: operator.id }, { positionId: projection.id }] },
            { ministryId: music.id, positions: [{ positionId: implicitPositionId(music.id) }] },
        ],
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
    // Bob is NOT in MinistryPerson for Sound (assigned ad-hoc)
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
    const daveCtx = await resolveChurchContext(dave.actor, { id: church.id });

    return {
        church,
        admin,
        sound,
        music,
        operator,
        projection,
        service1,
        service2,
        schedule1,
        schedule2,
        alice,
        bob,
        carol,
        dave,
        aliceLink,
        bobLink,
        carolLink,
        daveLink,
        aliceCtx,
        bobCtx,
        carolCtx,
        daveCtx,
        aliceAssignment,
        bobAssignment,
    };
}

describe("Swaps and Handovers — propose and inspect", () => {
    it("proposes a cross-Position Swap (even when target is outside MinistryPerson), lists, inspects and audits anonymously", async () => {
        const f = await setupSwapFixture();

        const options = await getSwapOptions(f.aliceCtx, { assignmentId: f.aliceAssignment.id });
        expect(options.blocker).toBeNull();
        expect(options.swapTargets).toHaveLength(1);
        expect(options.swapTargets[0]).toMatchObject({
            assignmentId: f.bobAssignment.id,
            positionId: f.projection.id,
            person: { personId: f.bob.login.personId, name: "Bob" },
        });
        // Carol is in MinistryPerson; Bob is NOT in MinistryPerson so Bob is excluded from Handover recipients
        expect(options.handoverRecipients.map((r) => r.personId)).toEqual([f.carol.login.personId]);

        const created = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "  Family trip  ",
        });

        expect(created).toMatchObject({
            kind: "swap",
            status: "pending",
            voidReason: null,
            ministry: { ministryId: f.sound.id, name: "Sound" },
            requester: { personId: f.alice.login.personId, name: "Alice" },
            recipient: { personId: f.bob.login.personId, name: "Bob" },
            requesterAssignment: { id: f.aliceAssignment.id, positionId: f.operator.id, positionName: "Operator" },
            targetAssignment: { id: f.bobAssignment.id, positionId: f.projection.id, positionName: "Projection" },
            reason: "Family trip",
            role: "requester",
            resolvedAt: null,
        });

        // Bob sees it as recipient with pendingReceivedCount = 1
        const bobList = await listSwaps(f.bobCtx, listSwapsQuery.parse({}));
        expect(bobList.pendingReceivedCount).toBe(1);
        expect(bobList.data).toHaveLength(1);
        expect(bobList.data[0]).toMatchObject({ id: created.id, role: "recipient", reason: "Family trip" });

        // Alice sees pendingReceivedCount = 0
        const aliceList = await listSwaps(f.aliceCtx, listSwapsQuery.parse({ status: "pending" }));
        expect(aliceList.pendingReceivedCount).toBe(0);
        expect(aliceList.data).toHaveLength(1);
        expect((await listSwaps(f.aliceCtx, listSwapsQuery.parse({ status: "history" }))).data).toHaveLength(0);

        // Participant detail works; unrelated user cannot see it
        expect((await getSwap(f.bobCtx, created.id)).role).toBe("recipient");
        await expect(getSwap(f.carolCtx, created.id)).rejects.toMatchObject({ status: 404, code: "SWAP_NOT_FOUND" });

        // API key works with owner permissions
        const bobKeyCtx = await resolveChurchContext(apiKeyActorFor(f.bob.login), { id: f.church.id });
        expect((await getSwap(bobKeyCtx, created.id)).id).toBe(created.id);

        // Audit metadata is strictly anonymous (no reason text or names)
        const auditRow = await db.auditLog.findFirstOrThrow({
            where: { churchId: f.church.id, action: "swap.create", entityId: created.id },
        });
        expect(auditRow.entity).toBe("swapRequest");
        expect(auditRow.metadata).toMatchObject({
            kind: "swap",
            ministryId: f.sound.id,
            requesterAssignmentId: f.aliceAssignment.id,
            targetAssignmentId: f.bobAssignment.id,
            hasReason: true,
        });
        expect(JSON.stringify(auditRow.metadata)).not.toContain("Family trip");
        expect(JSON.stringify(auditRow.metadata)).not.toContain("Alice");
        expect(JSON.stringify(auditRow.metadata)).not.toContain("Bob");
    });

    it("enforces Handover MinistryPerson rule (excludes MinistryLeader not in MinistryPerson) and allows blank reason as null", async () => {
        const f = await setupSwapFixture();
        // Dave leads Sound but is NOT in MinistryPerson
        await nameMinistryLeader(f.admin, f.sound.id, { personId: f.dave.login.personId });

        const options = await getSwapOptions(f.aliceCtx, { assignmentId: f.aliceAssignment.id });
        expect(options.handoverRecipients.map((r) => r.personId)).toEqual([f.carol.login.personId]);

        await expect(
            createSwap(f.aliceCtx, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                recipientPersonId: f.dave.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_RECIPIENT_INELIGIBLE" });

        const handover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: "   ",
        });
        expect(handover).toMatchObject({
            kind: "handover",
            status: "pending",
            targetAssignment: null,
            recipient: { personId: f.carol.login.personId },
            reason: null,
        });
    });

    it("enforces Login, Guest, minor and Require consent eligibility rules", async () => {
        const f = await setupSwapFixture({ requireConsent: true });

        // Person without a Login cannot be Handover or Swap recipient
        const noLogin = await personWithoutLogin(f.church, { name: "No Login" });
        await giveConsent(noLogin.link.id);
        await addMinistryPerson(f.admin, f.sound.id, { personId: noLogin.person.id });
        const s2WithNoLogin = await addAssignment(
            f.admin,
            { serviceId: f.service2.id, ministryId: f.sound.id },
            { personId: noLogin.person.id, positionId: f.operator.id },
        );
        const noLoginAssign = s2WithNoLogin.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === noLogin.person.id)!;

        // Dave has consentState = "notRequested" while requireConsent = true
        await addMinistryPerson(f.admin, f.sound.id, { personId: f.dave.login.personId });
        const s2WithDave = await addAssignment(
            f.admin,
            { serviceId: f.service2.id, ministryId: f.sound.id },
            { personId: f.dave.login.personId, positionId: f.projection.id },
        );
        const daveAssign = s2WithDave.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === f.dave.login.personId)!;

        // Pending and derived-expired consent Links
        const pendingUser = await regularLogin({ name: "Pending Consent" });
        const pendingLink = await linkLogin(pendingUser.login, f.church);
        await db.link.update({
            where: { id: pendingLink.id },
            data: { consentState: "pending", consentSentAt: new Date(), consentExpiresAt: new Date(Date.now() + 86400000) },
        });
        await addMinistryPerson(f.admin, f.sound.id, { personId: pendingUser.login.personId });

        const expiredUser = await regularLogin({ name: "Expired Consent" });
        const expiredLink = await linkLogin(expiredUser.login, f.church);
        await db.link.update({
            where: { id: expiredLink.id },
            data: {
                consentState: "pending",
                consentSentAt: new Date("2025-01-01T00:00:00Z"),
                consentExpiresAt: new Date("2025-02-01T00:00:00Z"),
            },
        });
        await addMinistryPerson(f.admin, f.sound.id, { personId: expiredUser.login.personId });

        // Minor with Login (given consent) and Guest with Login (given consent) are eligible
        const minor = await regularLogin({ name: "Minor User" });
        const minorLink = await linkLogin(minor.login, f.church);
        await db.link.update({
            where: { id: minorLink.id },
            data: {
                guardianName: "Parent",
                guardianEmail: "parent@example.com",
                consentState: "given",
                consentDate: new Date(),
                consentVersion: 1,
            },
        });
        await addMinistryPerson(f.admin, f.sound.id, { personId: minor.login.personId });

        const guest = await regularLogin({ name: "Guest User" });
        const guestLink = await linkLogin(guest.login, f.church);
        await db.link.update({
            where: { id: guestLink.id },
            data: { guest: true, guestFrom: "Other Church", consentState: "given", consentDate: new Date(), consentVersion: 1 },
        });
        await addMinistryPerson(f.admin, f.sound.id, { personId: guest.login.personId });

        // Options for Alice exclude noLogin, dave, pendingUser, expiredUser; include carol, minor, guest
        const options = await getSwapOptions(f.aliceCtx, { assignmentId: f.aliceAssignment.id });
        expect(options.handoverRecipients.map((r) => r.personId).toSorted()).toEqual(
            [f.carol.login.personId, minor.login.personId, guest.login.personId].toSorted(),
        );
        expect(options.swapTargets.map((t) => t.assignmentId)).toEqual([f.bobAssignment.id]);

        // Dave (awaiting consent) is rejected on options and create
        await expect(getSwapOptions(f.daveCtx, { assignmentId: daveAssign.id })).rejects.toMatchObject({
            status: 403,
            code: "SWAP_AWAITING_CONSENT",
        });
        await expect(
            createSwap(f.daveCtx, {
                kind: "handover",
                requesterAssignmentId: daveAssign.id,
                requesterSchedulePublishedAt: s2WithDave.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 403, code: "SWAP_AWAITING_CONSENT" });

        // Alice cannot swap with noLogin or dave
        await expect(
            createSwap(f.aliceCtx, {
                kind: "swap",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                targetAssignmentId: noLoginAssign.id,
                targetSchedulePublishedAt: s2WithNoLogin.publishedAt!.toISOString(),
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_RECIPIENT_INELIGIBLE" });

        // Leader/admin cannot create on Alice's behalf
        await expect(
            createSwap(f.admin, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_OWN_ASSIGNMENT" });

        // Minor and Guest can receive and create
        const toMinor = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: minor.login.personId,
            reason: null,
        });
        expect(toMinor.recipient?.personId).toBe(minor.login.personId);

        // Turning requireConsent OFF allows Dave immediately
        await updateChurch(f.admin.actor, f.church.id, { requireConsent: false });
        const daveCtxAfter = await resolveChurchContext(f.dave.actor, { id: f.church.id });
        const daveHandover = await createSwap(daveCtxAfter, {
            kind: "handover",
            requesterAssignmentId: daveAssign.id,
            requesterSchedulePublishedAt: s2WithDave.publishedAt!.toISOString(),
            recipientPersonId: guest.login.personId,
            reason: null,
        });
        expect(daveHandover.recipient?.personId).toBe(guest.login.personId);
    });

    it("enforces collision rules while allowing same-Service cross-Position Swaps, Handover to another Position, and post-Decline proposals", async () => {
        const f = await setupSwapFixture();
        // Add Carol to Operator (same Position as Alice on Service 1) -> no-op Swap forbidden, Handover to Carol forbidden
        const s1Updated = await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.sound.id },
            { personId: f.carol.login.personId, positionId: f.operator.id },
        );
        const carolSamePos = s1Updated.positions
            .find((p) => p.positionId === f.operator.id)!
            .assignments.find((a) => a.person?.personId === f.carol.login.personId)!;

        // Add Dave to Projection on Service 1 (different Position, same Service) AND add Dave to MinistryPerson
        await addMinistryPerson(f.admin, f.sound.id, { personId: f.dave.login.personId });
        const s1WithDave = await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.sound.id },
            { personId: f.dave.login.personId, positionId: f.projection.id },
        );
        const daveOtherPos = s1WithDave.positions
            .find((p) => p.positionId === f.projection.id)!
            .assignments.find((a) => a.person?.personId === f.dave.login.personId)!;

        // Alice declines Operator on Service 2 -> she can still receive a Swap into Operator on Service 2 later
        const s2WithAliceDecline = await addAssignment(
            f.admin,
            { serviceId: f.service2.id, ministryId: f.sound.id },
            { personId: f.alice.login.personId, positionId: f.operator.id },
        );
        const aliceS2 = s2WithAliceDecline.positions
            .find((p) => p.positionId === f.operator.id)!
            .assignments.find((a) => a.person?.personId === f.alice.login.personId)!;
        await respondToAssignment(f.aliceCtx, { serviceId: f.service2.id, ministryId: f.sound.id }, aliceS2.id, {
            response: "decline",
            publishedAt: s2WithAliceDecline.publishedAt!.toISOString(),
        });
        // Add Carol to Operator on Service 2 (the Position Alice previously Declined)
        const s2WithCarol = await addAssignment(
            f.admin,
            { serviceId: f.service2.id, ministryId: f.sound.id },
            { personId: f.carol.login.personId, positionId: f.operator.id },
        );
        const carolS2 = s2WithCarol.positions
            .find((p) => p.positionId === f.operator.id)!
            .assignments.find((a) => a.person?.personId === f.carol.login.personId)!;

        const options = await getSwapOptions(f.aliceCtx, { assignmentId: f.aliceAssignment.id });
        // Carol's same-Position assignment on S1 is excluded; Dave's other-Position assignment on S1 IS included;
        // Carol's S2 Operator assignment is excluded because Carol ALREADY holds Operator on S1 (so Carol would hold S1 Operator twice!)
        expect(options.swapTargets.map((t) => t.assignmentId).toSorted()).toEqual([f.bobAssignment.id, daveOtherPos.id].toSorted());
        // Carol is excluded from Handover because she already occupies (S1, Operator); Dave IS included (holds Projection, not Operator)
        expect(options.handoverRecipients.map((r) => r.personId)).toEqual([f.dave.login.personId]);

        // No-op Swap rejected
        await expect(
            createSwap(f.aliceCtx, {
                kind: "swap",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: s1WithDave.publishedAt!.toISOString(),
                targetAssignmentId: carolSamePos.id,
                targetSchedulePublishedAt: s1WithDave.publishedAt!.toISOString(),
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_COLLISION" });

        // Duplicate occupancy Swap rejected (Carol already holds S1 Operator)
        await expect(
            createSwap(f.aliceCtx, {
                kind: "swap",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: s1WithDave.publishedAt!.toISOString(),
                targetAssignmentId: carolS2.id,
                targetSchedulePublishedAt: s2WithCarol.publishedAt!.toISOString(),
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_COLLISION" });

        // Handover to Carol (already holds S1 Operator) rejected
        await expect(
            createSwap(f.aliceCtx, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: s1WithDave.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_COLLISION" });

        // Same-Service cross-Position Swap (Alice Operator <-> Dave Projection on S1) succeeds!
        const sameServiceSwap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: s1WithDave.publishedAt!.toISOString(),
            targetAssignmentId: daveOtherPos.id,
            targetSchedulePublishedAt: s1WithDave.publishedAt!.toISOString(),
            reason: null,
        });
        expect(sameServiceSwap.kind).toBe("swap");

        // Post-Decline Handover: Carol offers her S2 Operator (which Alice previously declined) to Alice -> succeeds!
        const postDecline = await createSwap(f.carolCtx, {
            kind: "handover",
            requesterAssignmentId: carolS2.id,
            requesterSchedulePublishedAt: s2WithCarol.publishedAt!.toISOString(),
            recipientPersonId: f.alice.login.personId,
            reason: null,
        });
        expect(postDecline.recipient?.personId).toBe(f.alice.login.personId);
    });

    it("enforces window (past deadline ok, started/cancelled/timePending blocked), stale publishedAt, reason max 200 and concurrent pending lock", async () => {
        const f = await setupSwapFixture();
        // Set a confirmation deadline in the past while Service 1 starts in the future
        await db.schedule.update({ where: { id: f.schedule1.id! }, data: { confirmationDeadlineDate: "2028-05-01" } });

        // Stale publishedAt -> 409 SCHEDULE_PUBLICATION_CHANGED
        await expect(
            createSwap(f.aliceCtx, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: "2020-01-01T00:00:00.000Z",
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SCHEDULE_PUBLICATION_CHANGED" });

        // Reason > 200 chars rejected
        await expect(
            createSwap(f.aliceCtx, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: "a".repeat(201),
            }),
        ).rejects.toMatchObject({ status: 400, code: "SWAP_REASON_TOO_LONG" });

        // Time zone review (`timeStatus !== "resolved"`) blocks options and creation
        await updateChurch(f.admin.actor, f.church.id, { timeZone: "America/New_York" });
        const adminNy = await resolveChurchContext(f.admin.actor, { id: f.church.id });
        const dstService = await createService(adminNy, {
            name: "DST review service",
            localDate: "2028-11-06",
            startTime: "01:30",
            endTime: "03:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        await addAssignment(
            adminNy,
            { serviceId: dstService.id, ministryId: f.sound.id },
            { personId: f.alice.login.personId, positionId: f.operator.id },
        );
        const dstPub = await publishSchedule(adminNy, { serviceId: dstService.id, ministryId: f.sound.id });
        const dstAssign = dstPub.positions[0]!.assignments[0]!;
        const moved = await updateService(adminNy, dstService.id, { localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" });
        expect(moved.timeStatus).toBe("pending");
        const aliceAfterTz = await resolveChurchContext(f.alice.actor, { id: f.church.id });
        const dstSchedule = await getSchedule(adminNy, { serviceId: dstService.id, ministryId: f.sound.id });
        const pendingTimeOptions = await getSwapOptions(aliceAfterTz, { assignmentId: dstAssign.id });
        expect(pendingTimeOptions.blocker).toBe("serviceTimePending");
        await expect(
            createSwap(aliceAfterTz, {
                kind: "handover",
                requesterAssignmentId: dstAssign.id,
                requesterSchedulePublishedAt: dstSchedule.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_SERVICE_TIME_PENDING" });
        // Restore Church time zone back to America/Sao_Paulo for the remaining checks
        await updateChurch(f.admin.actor, f.church.id, { timeZone: "America/Sao_Paulo" });
        const s1Current = await getSchedule(f.admin, { serviceId: f.service1.id, ministryId: f.sound.id });
        const s2Current = await getSchedule(f.admin, { serviceId: f.service2.id, ministryId: f.sound.id });
        const aliceCtx = await resolveChurchContext(f.alice.actor, { id: f.church.id });
        const bobCtx = await resolveChurchContext(f.bob.actor, { id: f.church.id });

        // Service already started -> blocked
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2028-06-03T12:00:00Z"));
        const startedOptions = await getSwapOptions(aliceCtx, { assignmentId: f.aliceAssignment.id });
        expect(startedOptions.blocker).toBe("serviceStarted");
        await expect(
            createSwap(aliceCtx, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: s1Current.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_SERVICE_UNAVAILABLE" });

        // Past confirmation deadline (2028-05-01) but before Service start (2028-06-03T12:00Z) -> succeeds!
        vi.setSystemTime(new Date("2028-06-03T11:30:00Z"));

        // Concurrent opposing creates on (A1 <-> A2) race cleanly under the Church lock: exactly one wins!
        const [r1, r2] = await Promise.allSettled([
            createSwap(aliceCtx, {
                kind: "swap",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: s1Current.publishedAt!.toISOString(),
                targetAssignmentId: f.bobAssignment.id,
                targetSchedulePublishedAt: s2Current.publishedAt!.toISOString(),
                reason: "a".repeat(200),
            }),
            createSwap(bobCtx, {
                kind: "swap",
                requesterAssignmentId: f.bobAssignment.id,
                requesterSchedulePublishedAt: s2Current.publishedAt!.toISOString(),
                targetAssignmentId: f.aliceAssignment.id,
                targetSchedulePublishedAt: s1Current.publishedAt!.toISOString(),
                reason: null,
            }),
        ]);
        const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
        const rejected = [r1, r2].filter((r) => r.status === "rejected");
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: "SWAP_ALREADY_PENDING" });

        // Both A1 and A2 now report alreadyPending in options
        const a1Opts = await getSwapOptions(f.aliceCtx, { assignmentId: f.aliceAssignment.id });
        const a2Opts = await getSwapOptions(f.bobCtx, { assignmentId: f.bobAssignment.id });
        expect(a1Opts.blocker).toBe("alreadyPending");
        expect(a2Opts.blocker).toBe("alreadyPending");

        // Cancelled Service blocks options and create
        vi.useRealTimers();
        const s3 = await createService(f.admin, {
            name: "Cancelled service",
            localDate: "2028-06-17",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        await addAssignment(
            f.admin,
            { serviceId: s3.id, ministryId: f.sound.id },
            { personId: f.alice.login.personId, positionId: f.operator.id },
        );
        const s3Pub = await publishSchedule(f.admin, { serviceId: s3.id, ministryId: f.sound.id });
        const s3Assign = s3Pub.positions[0]!.assignments[0]!;
        await changeServiceStatus(f.admin, s3.id, "cancel");

        expect((await getSwapOptions(f.aliceCtx, { assignmentId: s3Assign.id })).blocker).toBe("serviceCancelled");
        await expect(
            createSwap(f.aliceCtx, {
                kind: "handover",
                requesterAssignmentId: s3Assign.id,
                requesterSchedulePublishedAt: s3Pub.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_SERVICE_UNAVAILABLE" });
    });
});

describe("Swaps and Handovers — accept, refuse and withdraw", () => {
    it("accepts a Swap, replaces Assignments as Confirmed, bumps Schedule.updatedAt without changing publishedAt, invalidates old Response links, chains, emits roster webhooks only and audits anonymously", async () => {
        const f = await setupSwapFixture();
        const endpoint = await createWebhookEndpoint(f.admin, {
            url: "https://example.com/swaps-webhook",
            events: ["assignment.added", "assignment.removed"],
            description: "Swap roster hook",
        });

        // Create a ResponseLink for Alice's original Assignment
        const responseLinkRow = await db.responseLink.create({
            data: {
                assignmentId: f.aliceAssignment.id,
                personId: f.alice.login.personId,
                notificationId: "01900000-0000-7000-8000-000000000001",
                publishedAt: f.schedule1.publishedAt!,
                expiresAt: new Date("2028-06-03T15:00:00Z"),
            },
        });
        const oldToken = responseLinkToken(responseLinkRow.id);
        expect((await getResponseLink(null, oldToken)).state).toBe("open");

        const proposed = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Private note",
        });

        // Only recipient can accept; requester cannot accept
        await expect(acceptSwap(f.aliceCtx, proposed.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
        // Unrelated person gets 404
        await expect(acceptSwap(f.carolCtx, proposed.id)).rejects.toMatchObject({ status: 404, code: "SWAP_NOT_FOUND" });

        // Creating emits zero webhooks
        expect((await listWebhookDeliveries(f.admin, endpoint.id, listWebhookDeliveriesQuery.parse({}))).data).toHaveLength(0);

        const s1Before = await db.schedule.findUniqueOrThrow({ where: { id: f.schedule1.id! } });
        const s2Before = await db.schedule.findUniqueOrThrow({ where: { id: f.schedule2.id! } });

        const accepted = await acceptSwap(f.bobCtx, proposed.id);
        expect(accepted).toMatchObject({
            id: proposed.id,
            status: "accepted",
            voidReason: null,
            canAccept: false,
            canRefuse: false,
            canWithdraw: false,
            resultRequesterAssignmentId: expect.any(String),
            resultRecipientAssignmentId: expect.any(String),
        });
        expect(accepted.resolvedAt).toBeInstanceOf(Date);

        // Old Assignments logically deleted; new Assignments Confirmed with respondedAt
        const oldAssignments = await db.assignment.findMany({
            where: { id: { in: [f.aliceAssignment.id, f.bobAssignment.id] } },
        });
        expect(oldAssignments.every((a) => a.deletedAt !== null)).toBe(true);

        const newAliceAssign = await db.assignment.findUniqueOrThrow({ where: { id: accepted.resultRequesterAssignmentId! } });
        const newBobAssign = await db.assignment.findUniqueOrThrow({ where: { id: accepted.resultRecipientAssignmentId! } });
        expect(newAliceAssign).toMatchObject({
            scheduleId: f.schedule2.id,
            positionId: f.projection.id,
            linkId: f.aliceLink.id,
            status: "confirmed",
        });
        expect(newAliceAssign.respondedAt).toBeInstanceOf(Date);
        expect(newBobAssign).toMatchObject({
            scheduleId: f.schedule1.id,
            positionId: f.operator.id,
            linkId: f.bobLink.id,
            status: "confirmed",
        });
        expect(newBobAssign.respondedAt).toBeInstanceOf(Date);

        // Schedule.updatedAt bumped while publishedAt and requiresPublicationVersion stay unchanged
        const s1After = await db.schedule.findUniqueOrThrow({ where: { id: f.schedule1.id! } });
        const s2After = await db.schedule.findUniqueOrThrow({ where: { id: f.schedule2.id! } });
        expect(s1After.updatedAt.getTime()).toBeGreaterThan(s1Before.updatedAt.getTime());
        expect(s2After.updatedAt.getTime()).toBeGreaterThan(s2Before.updatedAt.getTime());
        expect(s1After.publishedAt?.getTime()).toBe(s1Before.publishedAt?.getTime());
        expect(s2After.publishedAt?.getTime()).toBe(s2Before.publishedAt?.getTime());
        expect(s1After.requiresPublicationVersion).toBe(s1Before.requiresPublicationVersion);
        expect(s2After.requiresPublicationVersion).toBe(s2Before.requiresPublicationVersion);

        // Old ResponseLink reports noLongerApplies
        expect((await getResponseLink(null, oldToken)).state).toBe("noLongerApplies");

        // Chaining: Bob can immediately propose a Handover of his new Confirmed Assignment to Carol
        const chained = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: newBobAssign.id,
            requesterSchedulePublishedAt: s1After.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        expect(chained.status).toBe("pending");

        // Webhooks: only assignment.removed (2) and assignment.added (2), no reason
        const deliveries = (await listWebhookDeliveries(f.admin, endpoint.id, listWebhookDeliveriesQuery.parse({}))).data;
        expect(deliveries.map((d) => d.eventType).toSorted()).toEqual([
            "assignment.added",
            "assignment.added",
            "assignment.removed",
            "assignment.removed",
        ]);
        expect(JSON.stringify(deliveries)).not.toContain("Private note");

        // Audit swap.accept is anonymous
        const auditRow = await db.auditLog.findFirstOrThrow({
            where: { churchId: f.church.id, action: "swap.accept", entityId: proposed.id },
        });
        expect(auditRow.entity).toBe("swapRequest");
        expect(auditRow.metadata).toMatchObject({
            kind: "swap",
            ministryId: f.sound.id,
            resultRequesterAssignmentId: newAliceAssign.id,
            resultRecipientAssignmentId: newBobAssign.id,
        });
        expect(JSON.stringify(auditRow.metadata)).not.toContain("Private note");

        // Terminal requests never reopen
        await expect(refuseSwap(f.bobCtx, proposed.id)).rejects.toMatchObject({ status: 409, code: "SWAP_NOT_PENDING" });
        await expect(withdrawSwap(f.aliceCtx, proposed.id)).rejects.toMatchObject({ status: 409, code: "SWAP_NOT_PENDING" });
    });

    it("accepts a Handover into a previously Declined Position and enforces MinistryPerson on Handover acceptance (not Swap)", async () => {
        const f = await setupSwapFixture();
        // Carol previously Declined Operator on Service 1
        const s1WithCarol = await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.sound.id },
            { personId: f.carol.login.personId, positionId: f.operator.id },
        );
        const carolDeclined = s1WithCarol.positions
            .find((p) => p.positionId === f.operator.id)!
            .assignments.find((a) => a.person?.personId === f.carol.login.personId)!;
        await respondToAssignment(f.carolCtx, { serviceId: f.service1.id, ministryId: f.sound.id }, carolDeclined.id, {
            response: "decline",
            publishedAt: s1WithCarol.publishedAt!.toISOString(),
        });

        const handover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: s1WithCarol.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });

        const accepted = await acceptSwap(f.carolCtx, handover.id);
        expect(accepted).toMatchObject({
            status: "accepted",
            resultRequesterAssignmentId: null,
            resultRecipientAssignmentId: expect.any(String),
        });
        // Both the old Declined row (history) and the new Confirmed row exist on Schedule 1
        const s1After = await getSchedule(f.admin, { serviceId: f.service1.id, ministryId: f.sound.id });
        const operatorAssignments = s1After.positions.find((p) => p.positionId === f.operator.id)!.assignments;
        expect(
            operatorAssignments
                .filter((a) => a.person?.personId === f.carol.login.personId)
                .map((a) => a.status)
                .toSorted(),
        ).toEqual(["confirmed", "declined"]);

        // Losing MinistryPerson voids a Pending Handover immediately (participantUnavailable) and prevents acceptance
        await addMinistryPerson(f.admin, f.sound.id, { personId: f.dave.login.personId });
        const handoverToDave = await createSwap(f.carolCtx, {
            kind: "handover",
            requesterAssignmentId: accepted.resultRecipientAssignmentId!,
            requesterSchedulePublishedAt: s1After.publishedAt!.toISOString(),
            recipientPersonId: f.dave.login.personId,
            reason: null,
        });
        await removeMinistryPerson(f.admin, f.sound.id, f.dave.login.personId);
        expect(await getSwap(f.carolCtx, handoverToDave.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        await expect(acceptSwap(f.daveCtx, handoverToDave.id)).rejects.toMatchObject({
            status: 409,
            code: "SWAP_NOT_PENDING",
        });
    });

    it("refuses and withdraws without webhooks, voids competing Handovers on accept (positionAlreadyFilled) and serializes concurrent accept/withdraw races", async () => {
        const f = await setupSwapFixture();
        const endpoint = await createWebhookEndpoint(f.admin, {
            url: "https://example.com/swaps-no-hook",
            events: ["assignment.added", "assignment.removed"],
            description: "No hook on refuse/withdraw",
        });

        // Refuse & Withdraw emit no webhooks and enforce roles
        const toRefuse = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await expect(refuseSwap(f.aliceCtx, toRefuse.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
        await expect(withdrawSwap(f.carolCtx, toRefuse.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_REQUESTER" });

        const refused = await refuseSwap(f.carolCtx, toRefuse.id);
        expect(refused.status).toBe("refused");
        expect(refused.resolvedAt).toBeInstanceOf(Date);

        // Now Alice can propose again on the same Assignment, and withdraw it
        const toWithdraw = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        const withdrawn = await withdrawSwap(f.aliceCtx, toWithdraw.id);
        expect(withdrawn.status).toBe("withdrawn");
        expect(withdrawn.resolvedAt).toBeInstanceOf(Date);
        expect((await listWebhookDeliveries(f.admin, endpoint.id, listWebhookDeliveriesQuery.parse({}))).data).toHaveLength(0);

        // Two competing Pending Handovers to Carol for the same (schedule1, operator):
        const s1TwoOps = await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.sound.id },
            { personId: f.dave.login.personId, positionId: f.operator.id },
        );
        const daveOpAssign = s1TwoOps.positions
            .find((p) => p.positionId === f.operator.id)!
            .assignments.find((a) => a.person?.personId === f.dave.login.personId)!;

        const h1 = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: s1TwoOps.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        const h2 = await createSwap(f.daveCtx, {
            kind: "handover",
            requesterAssignmentId: daveOpAssign.id,
            requesterSchedulePublishedAt: s1TwoOps.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        expect([h1.status, h2.status]).toEqual(["pending", "pending"]);

        // Accepting h1 automatically turns h2 void with positionAlreadyFilled and audits swap.void
        await acceptSwap(f.carolCtx, h1.id);
        const h2After = await getSwap(f.daveCtx, h2.id);
        expect(h2After).toMatchObject({ status: "void", voidReason: "positionAlreadyFilled" });
        expect(h2After.resolvedAt).toBeInstanceOf(Date);
        const voidAudit = await db.auditLog.findFirstOrThrow({
            where: { churchId: f.church.id, action: "swap.void", entityId: h2.id },
        });
        expect(voidAudit.metadata).toMatchObject({ voidReason: "positionAlreadyFilled" });

        // Concurrent double-accept race: exactly one succeeds
        const race1 = await createSwap(f.daveCtx, {
            kind: "swap",
            requesterAssignmentId: daveOpAssign.id,
            requesterSchedulePublishedAt: s1TwoOps.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });
        const doubleAccept = await Promise.allSettled([acceptSwap(f.bobCtx, race1.id), acceptSwap(f.bobCtx, race1.id)]);
        expect(doubleAccept.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(doubleAccept.filter((r) => r.status === "rejected")).toHaveLength(1);
        expect((doubleAccept.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({
            status: 409,
            code: "SWAP_NOT_PENDING",
        });

        // Concurrent accept-vs-withdraw race: exactly one succeeds
        const wonSwap = (
            doubleAccept.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof acceptSwap>>>
        ).value;
        const race2 = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: wonSwap.resultRecipientAssignmentId!,
            requesterSchedulePublishedAt: s1TwoOps.publishedAt!.toISOString(),
            recipientPersonId: f.alice.login.personId,
            reason: null,
        });
        const acceptVsWithdraw = await Promise.allSettled([acceptSwap(f.aliceCtx, race2.id), withdrawSwap(f.bobCtx, race2.id)]);
        expect(acceptVsWithdraw.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(acceptVsWithdraw.filter((r) => r.status === "rejected")).toHaveLength(1);
        expect((acceptVsWithdraw.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({
            status: 409,
            code: "SWAP_NOT_PENDING",
        });
    });

    it("blocks accept while Service hours are under time zone review while allowing refuse and withdraw", async () => {
        const f = await setupSwapFixture();
        const req1 = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        const req2 = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: f.bobAssignment.id,
            requesterSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });

        // Put both Services into time zone review via a simulated IANA rules update (ambiguous start)
        const ambiguousRules = {
            version: "9998a",
            resolve: (date: Parameters<typeof localHour>[0], time: string, zone: string) => {
                const hour = localHour(date, time, zone);
                return time === "09:00" ? { ...hour, instant: null, offsets: ["-02:00", "-03:00"] } : hour;
            },
        };
        await reconcileChurchServiceTimeZoneRules(f.church.id, ambiguousRules);

        const detail1 = await getSwap(f.carolCtx, req1.id);
        expect(detail1).toMatchObject({
            canAccept: false,
            canRefuse: true,
            canWithdraw: false,
            acceptBlocker: "serviceTimePending",
        });

        // Accept blocked with SWAP_SERVICE_TIME_PENDING
        await expect(acceptSwap(f.carolCtx, req1.id)).rejects.toMatchObject({
            status: 409,
            code: "SWAP_SERVICE_TIME_PENDING",
        });

        // Refuse and withdraw remain allowed while under time zone review
        expect((await refuseSwap(f.carolCtx, req1.id)).status).toBe("refused");
        expect((await withdrawSwap(f.bobCtx, req2.id)).status).toBe("withdrawn");
    });
});

describe("Swaps and Handovers — incoming Conflict warnings", () => {
    it("computes own incoming Conflicts (own & Church Unavailability, published overlapping Assignments, outgoing exclusion, Draft isolation) and leaks zero Conflicts on Handover options even for leaders/admins", async () => {
        const f = await setupSwapFixture();
        // Make Alice a Ministry leader AND Church admin to prove leadership still never sees colleague Conflicts in Swaps/Handovers
        await db.link.update({ where: { id: f.aliceLink.id }, data: { churchAdministrator: true } });
        await nameMinistryLeader(f.admin, f.sound.id, { personId: f.alice.login.personId });
        const aliceLeaderCtx = await resolveChurchContext(f.alice.actor, { id: f.church.id });

        // 1. Alice has her OWN Unavailability on Service 2's date (2028-06-10) AND a Church-recorded Unavailability on Service 2's hours
        const ownUnav = await unavailabilityRow({ personId: f.alice.login.personId }, { startDate: "2028-06-10", reason: "Trip" });
        const churchUnav = await unavailabilityRow(
            { linkId: f.aliceLink.id },
            { startDate: "2028-06-10", startTime: "08:00", endTime: "12:00" },
        );

        // 2. Alice has a PUBLISHED overlapping Assignment in Music on 2028-06-10 (shows as Conflict)
        //    AND a DRAFT Assignment in Music on 2028-06-03 (same-Service Draft MUST NOT show as Conflict!)
        const musicS2 = await createService(f.admin, {
            name: "Music rehearsal overlapping S2",
            localDate: "2028-06-10",
            startTime: "10:00",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.music.id, positions: [{ positionId: implicitPositionId(f.music.id) }] }],
        });
        await addAssignment(
            f.admin,
            { serviceId: musicS2.id, ministryId: f.music.id },
            { personId: f.alice.login.personId, positionId: implicitPositionId(f.music.id) },
        );
        const musicS2Pub = await publishSchedule(f.admin, { serviceId: musicS2.id, ministryId: f.music.id });
        const aliceMusicPubAssign = musicS2Pub.positions[0]!.assignments[0]!;

        // Draft in Music on Service 1 (2028-06-03) — MUST be ignored by publishedOnly: true!
        await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.music.id },
            { personId: f.alice.login.personId, positionId: implicitPositionId(f.music.id) },
        );

        // 3. Same-Service cross-Position Swap target (Dave on Projection of Service 1):
        //    Alice's outgoing Operator Assignment on Service 1 MUST be excluded (so zero assigned conflict!),
        //    and Alice's Draft in Music on Service 1 MUST be excluded (Draft isolation!).
        await addAssignment(
            f.admin,
            { serviceId: f.service1.id, ministryId: f.sound.id },
            { personId: f.dave.login.personId, positionId: f.projection.id },
        );
        const s1Updated = await getSchedule(f.admin, { serviceId: f.service1.id, ministryId: f.sound.id });
        const daveS1Assign = s1Updated.positions
            .find((p) => p.positionId === f.projection.id)!
            .assignments.find((a) => a.person?.personId === f.dave.login.personId)!;

        // 4. Overlapping-Service Swap target (Carol on a Sound Service overlapping Service 1: 2028-06-03 10:00–12:00):
        //    Alice's outgoing Assignment on Service 1 (09:00–11:00) overlaps 10:00–12:00, so it MUST be excluded!
        const overlappingS1 = await createService(f.admin, {
            name: "Late morning overlap",
            localDate: "2028-06-03",
            startTime: "10:00",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        await addAssignment(
            f.admin,
            { serviceId: overlappingS1.id, ministryId: f.sound.id },
            { personId: f.carol.login.personId, positionId: f.operator.id },
        );
        const overlapPub = await publishSchedule(f.admin, { serviceId: overlappingS1.id, ministryId: f.sound.id });
        const carolOverlapAssign = overlapPub.positions[0]!.assignments[0]!;

        // 5. Give Carol an Unavailability on 2028-06-03 so we prove Handover options NEVER reveal Carol's Conflicts to Alice (even as leader/admin!)
        const carolUnav = await unavailabilityRow({ personId: f.carol.login.personId }, { startDate: "2028-06-03" });

        const options = await getSwapOptions(aliceLeaderCtx, { assignmentId: f.aliceAssignment.id });

        // Bob's S2 target carries Alice's 2 Unavailabilities + Alice's published Music overlap
        const bobTarget = options.swapTargets.find((t) => t.assignmentId === f.bobAssignment.id)!;
        expect(bobTarget.conflicts).toEqual(
            expect.arrayContaining([
                { kind: "unavailable", unavailabilityId: ownUnav.id },
                { kind: "unavailable", unavailabilityId: churchUnav.id },
                {
                    kind: "assigned",
                    assignmentId: aliceMusicPubAssign.id,
                    ministryId: f.music.id,
                    ministryName: "Music",
                    serviceId: musicS2.id,
                    serviceName: "Music rehearsal overlapping S2",
                },
            ]),
        );
        expect(bobTarget.conflicts).toHaveLength(3);

        // Same-Service target (Dave on S1) has ZERO conflicts (Alice's outgoing S1 assignment excluded; Music Draft excluded)
        const daveTarget = options.swapTargets.find((t) => t.assignmentId === daveS1Assign.id)!;
        expect(daveTarget.conflicts).toEqual([]);

        // Overlapping-Service target (Carol on overlappingS1) has ZERO conflicts (Alice's outgoing S1 assignment excluded)
        const carolTarget = options.swapTargets.find((t) => t.assignmentId === carolOverlapAssign.id)!;
        expect(carolTarget.conflicts).toEqual([]);

        // Handover recipients carry NO conflict data whatsoever (even for leader/admin Alice!)
        expect(options.handoverRecipients).toHaveLength(1);
        expect(options.handoverRecipients[0]).toEqual({ personId: f.carol.login.personId, name: "Carol", photo: null });
        expect("conflicts" in options.handoverRecipients[0]!).toBe(false);

        // Creating Swap with Alice's Conflicts warns only and NEVER blocks!
        const overlapSwap = await createSwap(aliceLeaderCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: s1Updated.publishedAt!.toISOString(),
            targetAssignmentId: carolOverlapAssign.id,
            targetSchedulePublishedAt: overlapPub.publishedAt!.toISOString(),
            reason: null,
        });

        // Detail pane: requester sees NO `conflicts` property; recipient (Carol) sees her own incoming Conflict on S1,
        // excluding her own outgoing Assignment on overlappingS1!
        const requesterDetail = await getSwap(aliceLeaderCtx, overlapSwap.id);
        expect("conflicts" in requesterDetail).toBe(false);

        const recipientDetail = await getSwap(f.carolCtx, overlapSwap.id);
        expect(recipientDetail.conflicts).toEqual([{ kind: "unavailable", unavailabilityId: carolUnav.id }]);

        // Accepting despite own Unavailability succeeds and NEVER triggers unavailabilityKept notification
        const accepted = await acceptSwap(f.carolCtx, overlapSwap.id);
        expect(accepted.status).toBe("accepted");
        expect("conflicts" in accepted).toBe(false);
        expect("conflicts" in (await getSwap(f.carolCtx, overlapSwap.id))).toBe(false);

        const keptNotifications = await db.notification.findMany({
            where: { churchId: f.church.id, kind: "unavailabilityKept" },
        });
        expect(keptNotifications).toHaveLength(0);
    });
});

describe("Swaps and Handovers — negative transitions, cross-Church isolation and audit coverage", () => {
    it("rejects stale targetSchedulePublishedAt, inactive Links, inactive Churches, paused/deleted Services, cross-Church reads and audits refuse/withdraw anonymously", async () => {
        const f = await setupSwapFixture();

        // Stale targetSchedulePublishedAt on Swap -> 409 SCHEDULE_PUBLICATION_CHANGED
        await expect(
            createSwap(f.aliceCtx, {
                kind: "swap",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                targetAssignmentId: f.bobAssignment.id,
                targetSchedulePublishedAt: "2020-01-01T00:00:00.000Z",
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SCHEDULE_PUBLICATION_CHANGED" });

        // Create a Pending Swap, then check cross-Church isolation from a second Church
        const otherChurch = await administeredChurch();
        await linkLogin(f.alice.login, otherChurch.church);
        const aliceOtherCtx = await resolveChurchContext(f.alice.actor, { id: otherChurch.church.id });

        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Secret reason",
        });
        await expect(getSwap(aliceOtherCtx, swap.id)).rejects.toMatchObject({ status: 404, code: "SWAP_NOT_FOUND" });
        await expect(getSwapOptions(aliceOtherCtx, { assignmentId: f.aliceAssignment.id })).rejects.toMatchObject({
            status: 404,
            code: "SWAP_ASSIGNMENT_NOT_FOUND",
        });

        // Deactivating the requester's Link blocks acceptance with SWAP_REQUESTER_INELIGIBLE (not SWAP_RECIPIENT_INELIGIBLE)
        await deactivateLink(f.aliceLink);
        await expect(acceptSwap(f.bobCtx, swap.id)).rejects.toMatchObject({ status: 409, code: "SWAP_REQUESTER_INELIGIBLE" });
        // Reactivate Alice's Link and verify refuse + withdraw audit anonymity
        await db.link.update({ where: { id: f.aliceLink.id }, data: { active: true, deactivatedAt: null, deactivationCause: null } });

        await refuseSwap(f.bobCtx, swap.id);
        const refuseAudit = await db.auditLog.findFirstOrThrow({
            where: { churchId: f.church.id, action: "swap.refuse", entityId: swap.id },
        });
        expect(refuseAudit.metadata).toMatchObject({ kind: "swap", ministryId: f.sound.id });
        expect(JSON.stringify(refuseAudit.metadata)).not.toContain("Secret reason");

        const swap2 = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: "Another secret",
        });
        await withdrawSwap(f.aliceCtx, swap2.id);
        const withdrawAudit = await db.auditLog.findFirstOrThrow({
            where: { churchId: f.church.id, action: "swap.withdraw", entityId: swap2.id },
        });
        expect(withdrawAudit.metadata).toMatchObject({ kind: "handover", ministryId: f.sound.id });
        expect(JSON.stringify(withdrawAudit.metadata)).not.toContain("Another secret");

        // Inactive recipient Link excluded from options and rejected on create
        await deactivateLink(f.carolLink);
        expect((await getSwapOptions(f.aliceCtx, { assignmentId: f.aliceAssignment.id })).handoverRecipients).toEqual([]);
        await expect(
            createSwap(f.aliceCtx, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 409, code: "SWAP_RECIPIENT_INELIGIBLE" });

        // Paused Service and logically deleted Service cannot be proposed
        await db.service.update({ where: { id: f.service2.id }, data: { pausedAt: new Date() } });
        await expect(
            createSwap(f.aliceCtx, {
                kind: "swap",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                targetAssignmentId: f.bobAssignment.id,
                targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 404, code: "SWAP_ASSIGNMENT_NOT_FOUND" });

        await db.service.update({ where: { id: f.service1.id }, data: { deletedAt: new Date() } });
        await expect(
            createSwap(f.aliceCtx, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 404, code: "SWAP_ASSIGNMENT_NOT_FOUND" });

        // Inactive Church rejects mutations
        await deactivateChurchRow(f.church);
        await expect(
            createSwap(f.aliceCtx, {
                kind: "handover",
                requesterAssignmentId: f.aliceAssignment.id,
                requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
                recipientPersonId: f.carol.login.personId,
                reason: null,
            }),
        ).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
    });

    it("keeps Swaps and Handovers Ministry-wide even when people are restricted to other Positions", async () => {
        const f = await setupSwapFixture();
        // Restrict Alice to Operator only and Carol to Projection only; Alice can still hand over Operator to Carol
        await updateMinistryPersonPositions(f.admin, f.sound.id, f.alice.login.personId, {
            allPositions: false,
            positionIds: [f.operator.id],
        });
        await updateMinistryPersonPositions(f.admin, f.sound.id, f.carol.login.personId, {
            allPositions: false,
            positionIds: [f.projection.id],
        });

        const options = await getSwapOptions(f.aliceCtx, { assignmentId: f.aliceAssignment.id });
        expect(options.handoverRecipients.map((recipient) => recipient.personId)).toContain(f.carol.login.personId);

        const handover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        const accepted = await acceptSwap(f.carolCtx, handover.id);
        expect(accepted.status).toBe("accepted");
    });
});
