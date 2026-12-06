import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { addAssignment, getSchedule, publishSchedule, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService, updateService } from "@/features/services/service";
import { db } from "@/lib/db";
import { administeredChurch, apiKeyActorFor, linkLogin, personWithoutLogin, regularLogin } from "@test/db/factories";
import { listSwapsQuery } from "./schemas";
import { createSwap, getSwap, getSwapOptions, listSwaps } from "./service";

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
