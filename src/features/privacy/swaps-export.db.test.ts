import { describe, expect, it } from "vitest";
import { exportAccountData } from "@/features/account/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { updatePerson } from "@/features/persons/service";
import { createPosition } from "@/features/positions/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { changeServiceStatus, createService } from "@/features/services/service";
import { acceptSwap, createSwap, refuseSwap, withdrawSwap } from "@/features/swaps/service";
import { administeredChurch, linkLogin, regularLogin } from "@test/db/factories";
import {
    copyConsentLink,
    exportPersonData,
    getManagedData,
    getMyChurch,
    giveConsent,
    giveOwnConsent,
    publishNotice,
    removePerson,
} from "./service";

async function setupExportFixture() {
    const { church, context: initialAdmin } = await administeredChurch({ defaultLanguage: "en" });
    await updateChurch(initialAdmin.actor, church.id, {
        requireConsent: true,
        dataProtectionContact: { name: "Privacy contact", email: "privacy@example.com" },
    });
    const admin = await resolveChurchContext(initialAdmin.actor, { id: church.id });
    const notice = await publishNotice(admin, {});

    const sound = await createMinistry(admin, { name: "Sound", icon: "audio-lines", description: null });
    const operator = await createPosition(admin, sound.id, { name: "Operator", defaultCoverage: 1 });
    const projection = await createPosition(admin, sound.id, { name: "Projection", defaultCoverage: 1 });

    const alice = await regularLogin({ name: "Alice Exporter" });
    const bob = await regularLogin({ name: "Bob Counterpart" });
    const carol = await regularLogin({ name: "Carol Removed" });
    const dan = await regularLogin({ name: "Dan Minor" });

    await linkLogin(alice.login, church);
    await linkLogin(bob.login, church);
    await linkLogin(carol.login, church);
    await linkLogin(dan.login, church);

    await giveOwnConsent(alice.actor, church.id, { version: notice.number, language: "en" });
    await giveOwnConsent(bob.actor, church.id, { version: notice.number, language: "en" });
    await giveOwnConsent(carol.actor, church.id, { version: notice.number, language: "en" });

    // Dan is a minor with a Login whose Guardian gives Consent and receives a manage token
    await updatePerson(admin, dan.login.personId, {
        guardian: { name: "Dan Guardian", email: "dan-guardian@example.com", phone: null },
    });
    const { url: danUrl } = await copyConsentLink(admin, dan.login.personId);
    const { manageToken: danManageToken } = await giveConsent(null, danUrl.split("/consent/")[1]!, {
        version: notice.number,
        language: "en",
        guardianConfirmed: true,
    });

    await addMinistryPerson(admin, sound.id, { personId: alice.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: bob.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: carol.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: dan.login.personId });

    const service1 = await createService(admin, {
        name: "Sabbath 1",
        localDate: "2028-07-01",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }, { positionId: projection.id }] }],
    });
    const service2 = await createService(admin, {
        name: "Sabbath 2",
        localDate: "2028-07-08",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }, { positionId: projection.id }] }],
    });
    const service3 = await createService(admin, {
        name: "Sabbath 3",
        localDate: "2028-07-15",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }] }],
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
    await addAssignment(
        admin,
        { serviceId: service3.id, ministryId: sound.id },
        { personId: alice.login.personId, positionId: operator.id },
    );
    const schedule3 = await publishSchedule(admin, { serviceId: service3.id, ministryId: sound.id });

    const aliceA1 = schedule1.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;
    const bobA2 = schedule2.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === bob.login.personId)!;
    const aliceA3 = schedule3.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;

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
        service3,
        schedule1,
        schedule2,
        schedule3,
        alice,
        bob,
        carol,
        dan,
        danManageToken: danManageToken!,
        aliceA1,
        bobA2,
        aliceA3,
        aliceCtx,
        bobCtx,
        carolCtx,
    };
}

describe("Swaps and Handovers in ChurchDataBlock exports", () => {
    it("includes Pending and historical Swaps and Handovers across all four surfaces with no top-level AccountExport field", async () => {
        const f = await setupExportFixture();

        // 1. Accepted Swap: Alice -> Bob with reason
        const accepted = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceA1.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobA2.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Family dinner",
        });
        await acceptSwap(f.bobCtx, accepted.id);

        // 2. Refused Handover: Alice -> Carol, then Carol is removed (counterpart null, reason erased)
        const refusedWithRemoved = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceA3.id,
            requesterSchedulePublishedAt: f.schedule3.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: "Secret reason with Carol",
        });
        await refuseSwap(f.carolCtx, refusedWithRemoved.id);
        await removePerson(f.admin, f.carol.login.personId, { confirmation: "Carol Removed" });

        // 3. Pending Handover: Alice -> Dan (minor with manage token)
        const pendingToDan = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceA3.id,
            requesterSchedulePublishedAt: f.schedule3.publishedAt!.toISOString(),
            recipientPersonId: f.dan.login.personId,
            reason: "Can you cover for me?",
        });

        // 4. Voided (serviceCancelled) Handover for Service 3 -> wait, let's test withdrawn separately on Bob's new assignment
        // Actually cancel nothing yet so pendingToDan stays Pending; test withdrawn on accepted Swap's resulting assignment?
        // Instead verify all 3 on Alice across admin export, My Churches, and Account export:
        const adminExport = await exportPersonData(f.admin, f.alice.login.personId);
        const myChurch = await getMyChurch(f.alice.actor, f.church.id);
        const accountExport = await exportAccountData(f.alice.actor);

        // Nothing added at the top level of AccountExport
        expect("swaps" in accountExport).toBe(false);

        const accountBlock = accountExport.links.find((block) => block.church.id === f.church.id)!;
        expect(myChurch.data.swaps).toEqual(adminExport.swaps);
        expect(accountBlock.swaps).toEqual(adminExport.swaps);

        expect(adminExport.swaps).toEqual([
            expect.objectContaining({
                id: pendingToDan.id,
                kind: "handover",
                role: "requester",
                status: "pending",
                voidReason: null,
                ministry: { id: f.sound.id, name: "Sound" },
                requesterAssignment: expect.objectContaining({
                    id: f.aliceA3.id,
                    service: expect.objectContaining({
                        id: f.service3.id,
                        name: "Sabbath 3",
                        localDate: "2028-07-15",
                        startTime: "09:00",
                        endTime: "11:00",
                        timeZone: f.church.timeZone,
                    }),
                    position: { id: f.operator.id, name: "Operator" },
                }),
                targetAssignment: null,
                counterpart: "Dan Minor",
                counterpartAwaitingConsent: false,
                reason: "Can you cover for me?",
                createdAt: expect.any(Date),
                resolvedAt: null,
            }),
            expect.objectContaining({
                id: refusedWithRemoved.id,
                kind: "handover",
                role: "requester",
                status: "refused",
                voidReason: null,
                counterpart: null,
                counterpartAwaitingConsent: false,
                reason: null,
                resolvedAt: expect.any(Date),
            }),
            expect.objectContaining({
                id: accepted.id,
                kind: "swap",
                role: "requester",
                status: "accepted",
                voidReason: null,
                requesterAssignment: expect.objectContaining({
                    id: f.aliceA1.id,
                    position: { id: f.operator.id, name: "Operator" },
                }),
                targetAssignment: expect.objectContaining({
                    id: f.bobA2.id,
                    service: expect.objectContaining({
                        id: f.service2.id,
                        name: "Sabbath 2",
                        localDate: "2028-07-08",
                    }),
                    position: { id: f.projection.id, name: "Projection" },
                }),
                counterpart: "Bob Counterpart",
                counterpartAwaitingConsent: false,
                reason: "Family dinner",
                resolvedAt: expect.any(Date),
            }),
        ]);

        // Zero contacts leaked on swaps
        const serializedSwaps = JSON.stringify(adminExport.swaps);
        expect(serializedSwaps).not.toContain(f.bob.login.email);
        expect(serializedSwaps).not.toContain(f.dan.login.email);
        expect(serializedSwaps).not.toContain("Carol Removed");
        expect(serializedSwaps).not.toContain("Secret reason with Carol");

        // Manage consent surface for Dan shows Dan's Pending Handover as recipient
        const managedData = await getManagedData(null, f.danManageToken);
        expect(managedData.swaps).toEqual([
            expect.objectContaining({
                id: pendingToDan.id,
                kind: "handover",
                role: "recipient",
                status: "pending",
                counterpart: "Alice Exporter",
                counterpartAwaitingConsent: false,
                reason: "Can you cover for me?",
            }),
        ]);

        // Cancel Service 3 -> pendingToDan turns void (serviceCancelled) and stays readable in export
        await changeServiceStatus(f.admin, f.service3.id, "cancel");
        const afterCancel = await exportPersonData(f.admin, f.alice.login.personId);
        expect(afterCancel.swaps[0]).toMatchObject({
            id: pendingToDan.id,
            status: "void",
            voidReason: "serviceCancelled",
            requesterAssignment: expect.objectContaining({
                service: expect.objectContaining({ status: "cancelled" }),
            }),
        });
    });

    it("masks an awaiting-Consent counterpart according to the viewer's visibility rule across exports", async () => {
        const f = await setupExportFixture();

        // Historical accepted Swap between Alice and Bob
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceA1.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobA2.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: "Before Bob became awaiting consent",
        });
        await acceptSwap(f.bobCtx, swap.id);

        // Historical Handover from Bob to Dan (minor with manage token)
        const handover = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceA3.id,
            requesterSchedulePublishedAt: f.schedule3.publishedAt!.toISOString(),
            recipientPersonId: f.dan.login.personId,
            reason: null,
        });
        await withdrawSwap(f.aliceCtx, handover.id);

        // Mark Bob and Alice minor so they re-enter awaiting Consent while Require consent is ON
        await updatePerson(f.admin, f.bob.login.personId, {
            guardian: { name: "Bob Guardian", email: "bob-g@example.com", phone: null },
        });
        await updatePerson(f.admin, f.alice.login.personId, {
            guardian: { name: "Alice Guardian", email: "alice-g@example.com", phone: null },
        });

        // 1. Ordinary person (Alice) in My Churches & Account export sees Bob's name masked
        const aliceMyChurch = await getMyChurch(f.alice.actor, f.church.id);
        const aliceAccount = await exportAccountData(f.alice.actor);
        const aliceAccountSwap = aliceAccount.links.find((b) => b.church.id === f.church.id)!.swaps.find((s) => s.id === swap.id)!;
        expect(aliceMyChurch.data.swaps.find((s) => s.id === swap.id)).toMatchObject({
            counterpart: null,
            counterpartAwaitingConsent: true,
        });
        expect(aliceAccountSwap).toMatchObject({
            counterpart: null,
            counterpartAwaitingConsent: true,
        });

        // 2. Manage consent holder (Dan's Guardian) sees awaiting-Consent Alice masked
        const danManaged = await getManagedData(null, f.danManageToken);
        expect(danManaged.swaps.find((s) => s.id === handover.id)).toMatchObject({
            counterpart: null,
            counterpartAwaitingConsent: true,
        });

        // 3. Church administrator exporting Alice's data CAN see Bob's name
        const adminExport = await exportPersonData(f.admin, f.alice.login.personId);
        expect(adminExport.swaps.find((s) => s.id === swap.id)).toMatchObject({
            counterpart: "Bob Counterpart",
            counterpartAwaitingConsent: true,
        });

        // 4. If Alice is named Ministry leader of Sound, Alice's own My Churches export CAN see Bob's name in Sound
        await nameMinistryLeader(f.admin, f.sound.id, { personId: f.alice.login.personId });
        const leaderMyChurch = await getMyChurch(f.alice.actor, f.church.id);
        expect(leaderMyChurch.data.swaps.find((s) => s.id === swap.id)).toMatchObject({
            counterpart: "Bob Counterpart",
            counterpartAwaitingConsent: true,
        });
    });
});
