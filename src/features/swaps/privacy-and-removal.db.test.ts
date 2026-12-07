import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteAccount } from "@/features/account/service";
import { deleteChurch, resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry } from "@/features/ministries/service";
import { myNotificationsQuery } from "@/features/notifications/schemas";
import { listMyNotifications } from "@/features/notifications/service";
import { updatePerson } from "@/features/persons/service";
import { createPosition } from "@/features/positions/service";
import {
    copyConsentLink,
    giveConsent,
    giveOwnConsent,
    leaveChurch,
    publishNotice,
    refuseConsent,
    refuseOwnConsent,
    removePerson,
    revokeConsent,
    revokeOwnConsent,
    runRetention,
} from "@/features/privacy/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { createService } from "@/features/services/service";
import { db } from "@/lib/db";
import { administeredChurch, instanceAdministrator, linkLogin, regularLogin } from "@test/db/factories";
import { confirmRetentionWarnings } from "@test/db/privacy";
import { acceptSwap, createSwap, expireStartedSwaps, getSwap, refuseSwap, withdrawSwap } from "./service";

afterEach(() => {
    vi.useRealTimers();
});

async function setupChurch({ requireConsent = false }: { requireConsent?: boolean } = {}) {
    const { church, context: initialAdmin } = await administeredChurch({ defaultLanguage: "en" });
    await updateChurch(initialAdmin.actor, church.id, {
        requireConsent,
        dataProtectionContact: { name: "Privacy contact", email: "privacy@example.com" },
    });
    const admin = await resolveChurchContext(initialAdmin.actor, { id: church.id });
    const notice = await publishNotice(admin, {});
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
        notice,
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

describe("Swaps and Handovers — Link deactivation", () => {
    it("voids Pending requests with participantUnavailable on admin deactivation and notifies only the other eligible party", async () => {
        const f = await setupChurch();
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Traveling",
        });

        await updatePerson(f.admin, f.bob.login.personId, { active: false });

        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toEqual([
            expect.objectContaining({
                kind: "swapVoided",
                swap: expect.objectContaining({ requestId: swap.id, voidReason: "participantUnavailable" }),
            }),
        ]);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toEqual([]);
    });

    it("voids Pending requests on Consent refused (in-app and token) and notifies only the other eligible party", async () => {
        const f = await setupChurch({ requireConsent: false });

        // 1. In-app refusal by recipient (Bob)
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });
        await refuseOwnConsent(f.bob.actor, f.church.id, { version: f.notice.number, language: "en" });

        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toEqual([]);

        // 2. Token-based refusal by Handover recipient (Carol)
        const handover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        const { url } = await copyConsentLink(f.admin, f.carol.login.personId);
        const token = url.split("/consent/")[1]!;
        await refuseConsent(null, token, { version: f.notice.number, language: "en" });

        expect(await getSwap(f.aliceCtx, handover.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        expect(await voidNotificationsOf(f.alice.actor, handover.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.carol.actor, handover.id)).toEqual([]);
    });

    it("voids Pending requests on Consent revoked (in-app and guardian token) and notifies only the other eligible party", async () => {
        const f = await setupChurch({ requireConsent: true });
        await giveOwnConsent(f.alice.actor, f.church.id, { version: f.notice.number, language: "en" });
        await giveOwnConsent(f.bob.actor, f.church.id, { version: f.notice.number, language: "en" });

        // 1. In-app revocation by requester (Alice)
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });
        await revokeOwnConsent(f.alice.actor, f.church.id);

        expect(await getSwap(f.bobCtx, swap.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toEqual([]);

        // 2. Guardian token revocation on minor Handover recipient (Carol)
        await updatePerson(f.admin, f.carol.login.personId, {
            guardian: { name: "Carol Guardian", email: "carol-guardian@example.com", phone: null },
        });
        const { url } = await copyConsentLink(f.admin, f.carol.login.personId);
        const requestToken = url.split("/consent/")[1]!;
        const { manageToken } = await giveConsent(null, requestToken, {
            version: f.notice.number,
            language: "en",
            guardianConfirmed: true,
        });
        const handover = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: f.bobAssignment.id,
            requesterSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await revokeConsent(null, manageToken!);

        expect(await getSwap(f.bobCtx, handover.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        expect(await voidNotificationsOf(f.bob.actor, handover.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.carol.actor, handover.id)).toEqual([]);
    });
});

describe("Swaps and Handovers — Awaiting Consent & Church deactivation", () => {
    it("voids Pending requests when a party is marked minor or their Guardian changes while Require consent is on, and preserves when Require consent is off", async () => {
        const f = await setupChurch({ requireConsent: true });
        await giveOwnConsent(f.alice.actor, f.church.id, { version: f.notice.number, language: "en" });
        await giveOwnConsent(f.bob.actor, f.church.id, { version: f.notice.number, language: "en" });

        // 1. Marked minor (Guardian set) while Require consent is on -> participantUnavailable, notifies ONLY Alice
        const swap1 = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });
        await updatePerson(f.admin, f.bob.login.personId, {
            guardian: { name: "Guardian One", email: "g1@example.com", phone: null },
        });
        expect(await getSwap(f.aliceCtx, swap1.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        expect(await voidNotificationsOf(f.alice.actor, swap1.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.bob.actor, swap1.id)).toEqual([]);

        // Guardian One consents so Bob can swap again
        const { url } = await copyConsentLink(f.admin, f.bob.login.personId);
        await giveConsent(null, url.split("/consent/")[1]!, {
            version: f.notice.number,
            language: "en",
            guardianConfirmed: true,
        });

        // 2. Guardian changed while Require consent is on -> participantUnavailable, notifies ONLY Alice
        const swap2 = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });
        await updatePerson(f.admin, f.bob.login.personId, {
            guardian: { name: "Guardian Two", email: "g2@example.com", phone: null },
        });
        expect(await getSwap(f.aliceCtx, swap2.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        expect(await voidNotificationsOf(f.alice.actor, swap2.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.bob.actor, swap2.id)).toEqual([]);

        // 3. With Require consent OFF, marking minor preserves Pending request
        await updateChurch(f.admin.actor, f.church.id, { requireConsent: false });
        const adminOff = await resolveChurchContext(f.admin.actor, { id: f.church.id });
        const aliceOff = await resolveChurchContext(f.alice.actor, { id: f.church.id });
        const handover = await createSwap(aliceOff, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        await updatePerson(adminOff, f.carol.login.personId, {
            guardian: { name: "Carol Guardian", email: "cg@example.com", phone: null },
        });
        expect(await getSwap(aliceOff, handover.id)).toMatchObject({ status: "pending", voidReason: null });
    });

    it("voids Pending requests involving non-consented parties when Require consent is turned back on, while preserving consented pairs", async () => {
        const f = await setupChurch({ requireConsent: false });
        // Alice and Bob consent; Carol does NOT consent
        await giveOwnConsent(f.alice.actor, f.church.id, { version: f.notice.number, language: "en" });
        await giveOwnConsent(f.bob.actor, f.church.id, { version: f.notice.number, language: "en" });

        // Handover from Alice (consented) to Carol (notRequested) -> will void, notifying ONLY Alice
        const handoverToCarol = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        // Handover from Bob (consented) to Alice (consented) -> stays pending
        const handoverToAlice = await createSwap(f.bobCtx, {
            kind: "handover",
            requesterAssignmentId: f.bobAssignment.id,
            requesterSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            recipientPersonId: f.alice.login.personId,
            reason: null,
        });

        await updateChurch(f.admin.actor, f.church.id, { requireConsent: true });

        const aliceOn = await resolveChurchContext(f.alice.actor, { id: f.church.id });
        const bobOn = await resolveChurchContext(f.bob.actor, { id: f.church.id });
        expect(await getSwap(aliceOn, handoverToCarol.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
        });
        expect(await voidNotificationsOf(f.alice.actor, handoverToCarol.id)).toHaveLength(1);
        expect(await voidNotificationsOf(f.carol.actor, handoverToCarol.id)).toEqual([]);

        expect(await getSwap(bobOn, handoverToAlice.id)).toMatchObject({
            status: "pending",
            voidReason: null,
        });
    });

    it("preserves Pending requests frozen (read-only) on Church deactivation until their Service starts", async () => {
        const f = await setupChurch({ requireConsent: false });
        const instanceAdmin = await instanceAdministrator();
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Keep frozen",
        });

        await updateChurch(instanceAdmin.actor, f.church.id, { active: false });

        const instanceCtx = await resolveChurchContext(instanceAdmin.actor, { id: f.church.id });
        expect(await getSwap(instanceCtx, swap.id)).toMatchObject({
            status: "pending",
            voidReason: null,
            acceptBlocker: "churchInactive",
            canAccept: false,
            canRefuse: false,
            canWithdraw: false,
        });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toEqual([]);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toEqual([]);

        // Actions are blocked while Church is inactive
        await expect(acceptSwap(f.bobCtx, swap.id)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        await expect(refuseSwap(f.bobCtx, swap.id)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        await expect(withdrawSwap(f.aliceCtx, swap.id)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });

        // Expires silently with serviceStarted once Service starts
        await expireStartedSwaps(new Date("2028-06-03T15:00:00Z"), f.church.id);
        expect(await getSwap(instanceCtx, swap.id)).toMatchObject({
            status: "void",
            voidReason: "serviceStarted",
        });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toEqual([]);
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toEqual([]);
    });
});

describe("Swaps and Handovers — Removal across all 5 paths", () => {
    it("administrator removal voids Pending requests, erases reason on both requester and recipient sides, detaches Links (including both-removed history) and anonymises Swap Notifications", async () => {
        const f = await setupChurch({ requireConsent: false });

        // 1. Historical accepted Swap with reason where requester (Alice) will be removed later
        const acceptedSwap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Alice private family reason",
        });
        await acceptSwap(f.bobCtx, acceptedSwap.id);

        // 2. Historical refused Handover with reason where recipient (Carol) will be removed first
        const service3 = await createService(f.admin, {
            name: "Sabbath morning 3",
            localDate: "2028-06-17",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        await addAssignment(
            f.admin,
            { serviceId: service3.id, ministryId: f.sound.id },
            { personId: f.alice.login.personId, positionId: f.operator.id },
        );
        const schedule3 = await publishSchedule(f.admin, { serviceId: service3.id, ministryId: f.sound.id });
        const aliceA3 = schedule3.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === f.alice.login.personId)!;

        const refusedHandover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: aliceA3.id,
            requesterSchedulePublishedAt: schedule3.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: "Reason involving Carol",
        });
        await refuseSwap(f.carolCtx, refusedHandover.id);

        // 3. Pending Handover from Alice to Carol with reason
        const pendingHandover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: aliceA3.id,
            requesterSchedulePublishedAt: schedule3.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: "Pending reason involving Carol",
        });

        // Remove recipient Carol -> voids Pending handover, erases reason on BOTH refused & pending, anonymises Alice's notifications
        await removePerson(f.admin, f.carol.login.personId, { confirmation: "Carol" });

        expect(await getSwap(f.aliceCtx, pendingHandover.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
            recipient: null,
            recipientAwaitingConsent: false,
            reason: null,
        });
        expect(await getSwap(f.aliceCtx, refusedHandover.id)).toMatchObject({
            status: "refused",
            recipient: null,
            recipientAwaitingConsent: false,
            reason: null,
        });
        // Surviving party Alice received swapVoided with counterpart anonymised (null)
        const aliceVoidNotifs = await voidNotificationsOf(f.alice.actor, pendingHandover.id);
        expect(aliceVoidNotifs).toEqual([
            expect.objectContaining({
                kind: "swapVoided",
                swap: expect.objectContaining({
                    requestId: pendingHandover.id,
                    voidReason: "participantUnavailable",
                    counterpart: null,
                }),
            }),
        ]);
        // Earlier Swap Notifications to Alice (swapRefused from Carol) also cleared Carol's name
        const aliceAllNotifs = (await listMyNotifications(f.alice.actor, myNotificationsQuery.parse({ pageSize: 50 }))).data;
        expect(JSON.stringify(aliceAllNotifs)).not.toContain("Carol");
        // Removed party Carol has no notifications left
        expect((await listMyNotifications(f.carol.actor, myNotificationsQuery.parse({ pageSize: 50 }))).data).toEqual([]);

        // Now remove requester Alice -> acceptedSwap loses Alice & reason, leader's swapCompleted anonymises Alice
        await removePerson(f.admin, f.alice.login.personId, { confirmation: "Alice" });
        expect(await getSwap(f.bobCtx, acceptedSwap.id)).toMatchObject({
            status: "accepted",
            requester: null,
            requesterAwaitingConsent: false,
            recipient: expect.objectContaining({ name: "Bob" }),
            reason: null,
        });
        // Both-parties-removed history stays readable to Church admin showing null on both sides ("Removed person")
        expect(await getSwap(f.admin, refusedHandover.id)).toMatchObject({
            status: "refused",
            requester: null,
            recipient: null,
            requesterAwaitingConsent: false,
            recipientAwaitingConsent: false,
            reason: null,
        });
        // Admin's swapCompleted notification for acceptedSwap no longer contains Alice
        const adminAllNotifs = (await listMyNotifications(f.admin.actor, myNotificationsQuery.parse({ pageSize: 50 }))).data;
        const completed = adminAllNotifs.find((n) => n.kind === "swapCompleted" && n.swap?.requestId === acceptedSwap.id);
        expect(completed?.swap).toMatchObject({ requester: null, recipient: "Bob" });
        expect(JSON.stringify(adminAllNotifs)).not.toContain("Alice");
    });

    it("person leaving voids Pending requests, notifies surviving party, erases reason and anonymises Notifications", async () => {
        const f = await setupChurch({ requireConsent: false });
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Leaving soon",
        });

        await leaveChurch(f.bob.actor, f.church.id, { confirmation: f.church.name });

        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
            recipient: null,
            reason: null,
        });
        expect(await voidNotificationsOf(f.alice.actor, swap.id)).toEqual([
            expect.objectContaining({
                kind: "swapVoided",
                swap: expect.objectContaining({ requestId: swap.id, voidReason: "participantUnavailable", counterpart: null }),
            }),
        ]);
    });

    it("retention removal erases reason, detaches Link and anonymises Swap Notifications", async () => {
        const f = await setupChurch({ requireConsent: false });
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Will be erased by retention",
        });
        await acceptSwap(f.bobCtx, swap.id);

        // Deactivate Bob backdated so retention removes him after warning + 30 days
        await updatePerson(f.admin, f.bob.login.personId, { active: false });
        await db.link.update({ where: { id: f.bobLink.id }, data: { deactivatedAt: new Date("2023-01-01T12:00:00Z") } });
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
        await runRetention();
        await confirmRetentionWarnings();
        vi.setSystemTime(new Date("2026-01-31T12:00:00Z"));
        await runRetention();

        expect(await getSwap(f.aliceCtx, swap.id)).toMatchObject({
            status: "accepted",
            recipient: null,
            recipientAwaitingConsent: false,
            reason: null,
        });
        const aliceNotifs = (await listMyNotifications(f.alice.actor, myNotificationsQuery.parse({ pageSize: 50 }))).data;
        expect(JSON.stringify(aliceNotifs)).not.toContain("Bob");
    });

    it("login deletion voids Pending requests, notifies surviving party, erases reason and anonymises Notifications", async () => {
        const f = await setupChurch({ requireConsent: false });
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Before deleting account",
        });

        await deleteAccount(f.alice.actor, { confirmEmail: f.alice.login.email });

        expect(await getSwap(f.bobCtx, swap.id)).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
            requester: null,
            reason: null,
        });
        expect(await voidNotificationsOf(f.bob.actor, swap.id)).toEqual([
            expect.objectContaining({
                kind: "swapVoided",
                swap: expect.objectContaining({ requestId: swap.id, voidReason: "participantUnavailable", counterpart: null }),
            }),
        ]);
        const bobNotifs = (await listMyNotifications(f.bob.actor, myNotificationsQuery.parse({ pageSize: 50 }))).data;
        expect(JSON.stringify(bobNotifs)).not.toContain("Alice");
    });

    it("church deletion voids Pending requests with no Notifications, erases reason and detaches both Links", async () => {
        const f = await setupChurch({ requireConsent: false });
        const instanceAdmin = await instanceAdministrator();
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssignment.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssignment.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Church deleted reason",
        });

        await deleteChurch(instanceAdmin.actor, f.church.id, { name: f.church.name });

        const row = await db.swapRequest.findUniqueOrThrow({ where: { id: swap.id } });
        expect(row).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
            requesterLinkId: null,
            recipientLinkId: null,
            reason: null,
        });
        // Zero swapVoided Notifications created for this Church
        const voidNotifs = await db.notification.findMany({ where: { churchId: f.church.id, kind: "swapVoided" } });
        expect(voidNotifs).toEqual([]);
    });
});
