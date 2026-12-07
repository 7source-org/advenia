import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { createService } from "@/features/services/service";
import { createSwap, getHomeSwapSummary } from "@/features/swaps/service";
import { administeredChurch, instanceAdministrator, linkLogin, personWithoutLogin, regularLogin } from "@test/db/factories";
import { myAssignmentsQuery } from "./schemas";
import { addAssignment, getSchedule, listMyAssignments, publishSchedule } from "./service";

afterEach(() => {
    vi.useRealTimers();
});

async function setupScheduleSwapFixture() {
    const { church, context: adminCtx } = await administeredChurch();
    await updateChurch(adminCtx.actor, church.id, { requireConsent: false });
    const admin = await resolveChurchContext(adminCtx.actor, { id: church.id });

    const sound = await createMinistry(admin, { name: "Sound", icon: "audio-lines", description: null });
    const music = await createMinistry(admin, { name: "Music", icon: "music", description: null });
    const operator = await createPosition(admin, sound.id, { name: "Operator", defaultCoverage: 2 });
    const projection = await createPosition(admin, sound.id, { name: "Projection", defaultCoverage: 1 });

    const alice = await regularLogin({ name: "Alice" });
    const bob = await regularLogin({ name: "Bob" });
    const carol = await regularLogin({ name: "Carol" });
    const dave = await regularLogin({ name: "Dave" });
    const soundLeader = await regularLogin({ name: "Sound Leader" });
    const musicLeader = await regularLogin({ name: "Music Leader" });
    const instAdmin = await instanceAdministrator();
    const noLogin = await personWithoutLogin(church, { name: "Guest Without Login" });

    await Promise.all([
        linkLogin(alice.login, church),
        linkLogin(bob.login, church),
        linkLogin(carol.login, church),
        linkLogin(dave.login, church),
        linkLogin(soundLeader.login, church),
        linkLogin(musicLeader.login, church),
    ]);

    await nameMinistryLeader(admin, sound.id, { personId: soundLeader.login.personId });
    await nameMinistryLeader(admin, music.id, { personId: musicLeader.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: alice.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: bob.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: carol.login.personId });

    const service1 = await createService(admin, {
        name: "Sabbath 1",
        localDate: "2028-08-05",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }, { positionId: projection.id }] }],
    });
    const service2 = await createService(admin, {
        name: "Sabbath 2",
        localDate: "2028-08-12",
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
    await addAssignment(
        admin,
        { serviceId: service1.id, ministryId: sound.id },
        { personId: carol.login.personId, positionId: projection.id },
    );
    await addAssignment(admin, { serviceId: service1.id, ministryId: sound.id }, { personId: noLogin.person.id, positionId: operator.id });
    const schedule1 = await publishSchedule(admin, { serviceId: service1.id, ministryId: sound.id });

    await addAssignment(
        admin,
        { serviceId: service2.id, ministryId: sound.id },
        { personId: bob.login.personId, positionId: projection.id },
    );
    const schedule2 = await publishSchedule(admin, { serviceId: service2.id, ministryId: sound.id });

    const findAssign = (sched: typeof schedule1, personId: string) =>
        sched.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === personId)!;

    const aliceAssign = findAssign(schedule1, alice.login.personId);
    const carolAssign = findAssign(schedule1, carol.login.personId);
    const noLoginAssign = findAssign(schedule1, noLogin.person.id);
    const bobAssign = findAssign(schedule2, bob.login.personId);

    const [aliceCtx, bobCtx, carolCtx, daveCtx, soundLeaderCtx, musicLeaderCtx, instAdminCtx] = await Promise.all([
        resolveChurchContext(alice.actor, { id: church.id }),
        resolveChurchContext(bob.actor, { id: church.id }),
        resolveChurchContext(carol.actor, { id: church.id }),
        resolveChurchContext(dave.actor, { id: church.id }),
        resolveChurchContext(soundLeader.actor, { id: church.id }),
        resolveChurchContext(musicLeader.actor, { id: church.id }),
        resolveChurchContext(instAdmin.actor, { id: church.id }),
    ]);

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
        aliceAssign,
        carolAssign,
        noLoginAssign,
        bobAssign,
        aliceCtx,
        bobCtx,
        carolCtx,
        daveCtx,
        soundLeaderCtx,
        musicLeaderCtx,
        instAdminCtx,
    };
}

describe("Schedules pendingSwap summary and entry-point helpers", () => {
    it("exposes pendingSwap only to authorized viewers across all 6 roles and omits it for everyone else", async () => {
        const f = await setupScheduleSwapFixture();
        const swap = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssign.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssign.id,
            targetSchedulePublishedAt: f.schedule2.publishedAt!.toISOString(),
            reason: null,
        });

        const key1 = { serviceId: f.service1.id, ministryId: f.sound.id };
        const key2 = { serviceId: f.service2.id, ministryId: f.sound.id };
        const byId = (sched: Awaited<ReturnType<typeof getSchedule>>, id: string) =>
            sched.positions.flatMap((p) => p.assignments).find((a) => a.id === id)!;

        // 1. Requester party (Alice)
        const s1Alice = await getSchedule(f.aliceCtx, key1);
        expect(byId(s1Alice, f.aliceAssign.id).pendingSwap).toEqual({ id: swap.id, kind: "swap", role: "requester" });
        // Alice is NOT a party to Carol's Assignment -> pendingSwap omitted
        expect("pendingSwap" in byId(s1Alice, f.carolAssign.id)).toBe(false);
        // On Schedule 2, Alice IS a party to Bob's Assignment -> pendingSwap present with role: "requester"
        const s2Alice = await getSchedule(f.aliceCtx, key2);
        expect(byId(s2Alice, f.bobAssign.id).pendingSwap).toEqual({ id: swap.id, kind: "swap", role: "requester" });

        // 2. Recipient party (Bob)
        const s1Bob = await getSchedule(f.bobCtx, key1);
        expect(byId(s1Bob, f.aliceAssign.id).pendingSwap).toEqual({ id: swap.id, kind: "swap", role: "recipient" });
        expect("pendingSwap" in byId(s1Bob, f.carolAssign.id)).toBe(false);
        const s2Bob = await getSchedule(f.bobCtx, key2);
        expect(byId(s2Bob, f.bobAssign.id).pendingSwap).toEqual({ id: swap.id, kind: "swap", role: "recipient" });

        // 3. Same-Ministry leader (Sound Leader): sees pendingSwap on Alice AND null on Carol
        const s1SoundLeader = await getSchedule(f.soundLeaderCtx, key1);
        expect(byId(s1SoundLeader, f.aliceAssign.id).pendingSwap).toEqual({ id: swap.id, kind: "swap", role: null });
        expect(byId(s1SoundLeader, f.carolAssign.id).pendingSwap).toBeNull();

        // 4. Church administrator: sees pendingSwap on Alice AND null on Carol
        const s1Admin = await getSchedule(f.admin, key1);
        expect(byId(s1Admin, f.aliceAssign.id).pendingSwap).toEqual({ id: swap.id, kind: "swap", role: null });
        expect(byId(s1Admin, f.carolAssign.id).pendingSwap).toBeNull();

        // 5. Instance administrator (read-only Schedule inspection): sees pendingSwap on Alice AND null on Carol
        const s1Inst = await getSchedule(f.instAdminCtx, key1);
        expect(byId(s1Inst, f.aliceAssign.id).pendingSwap).toEqual({ id: swap.id, kind: "swap", role: null });
        expect(byId(s1Inst, f.carolAssign.id).pendingSwap).toBeNull();

        // 6. Other-Ministry leader (Music Leader): pendingSwap OMITTED on all Sound Assignments
        const s1MusicLeader = await getSchedule(f.musicLeaderCtx, key1);
        expect("pendingSwap" in byId(s1MusicLeader, f.aliceAssign.id)).toBe(false);
        expect("pendingSwap" in byId(s1MusicLeader, f.carolAssign.id)).toBe(false);

        // 7. Plain linked Person (Dave) and non-party Carol on Alice's Assignment: pendingSwap OMITTED
        const s1Dave = await getSchedule(f.daveCtx, key1);
        expect("pendingSwap" in byId(s1Dave, f.aliceAssign.id)).toBe(false);
        expect("pendingSwap" in byId(s1Dave, f.carolAssign.id)).toBe(false);
        const s1Carol = await getSchedule(f.carolCtx, key1);
        expect("pendingSwap" in byId(s1Carol, f.aliceAssign.id)).toBe(false);
        expect(byId(s1Carol, f.carolAssign.id).pendingSwap).toBeNull();
        expect(byId(s1Carol, f.carolAssign.id).canInitiateSwap).toBe(true);
        expect(byId(s1Alice, f.aliceAssign.id).canInitiateSwap).toBe(false);

        // listMyAssignments: Alice (requester), Bob (recipient), Carol (null, canInitiateSwap: true)
        const aliceMine = await listMyAssignments(f.aliceCtx, myAssignmentsQuery.parse({}));
        expect(aliceMine.data[0]).toMatchObject({
            pendingSwap: { id: swap.id, kind: "swap", role: "requester" },
            canInitiateSwap: false,
            swapBlocker: null,
        });
        const bobMine = await listMyAssignments(f.bobCtx, myAssignmentsQuery.parse({}));
        expect(bobMine.data[0]).toMatchObject({
            pendingSwap: { id: swap.id, kind: "swap", role: "recipient" },
            canInitiateSwap: false,
            swapBlocker: null,
        });
        const carolMine = await listMyAssignments(f.carolCtx, myAssignmentsQuery.parse({}));
        expect(carolMine.data[0]).toMatchObject({
            pendingSwap: null,
            canInitiateSwap: true,
            swapBlocker: null,
        });

        // Church Home summary for Bob (1 pending received) and Alice (0 pending received)
        expect(await getHomeSwapSummary(f.bobCtx)).toEqual({
            pendingReceivedCount: 1,
            firstPendingReceivedId: swap.id,
        });
        expect(await getHomeSwapSummary(f.aliceCtx)).toEqual({
            pendingReceivedCount: 0,
            firstPendingReceivedId: null,
        });

        // Once Service 1 starts, lazy expiry clears pendingSwap on reads, reports swapBlocker: "serviceStarted", and clears Bob's Home banner
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2028-08-05T12:00:00Z"));
        const s1AfterStart = await getSchedule(f.admin, key1);
        expect(byId(s1AfterStart, f.aliceAssign.id).pendingSwap).toBeNull();
        const aliceAfterStart = await listMyAssignments(f.aliceCtx, myAssignmentsQuery.parse({}));
        expect(aliceAfterStart.data[0]).toMatchObject({
            pendingSwap: null,
            canInitiateSwap: false,
            swapBlocker: "serviceStarted",
        });
        expect(await getHomeSwapSummary(f.bobCtx)).toEqual({ pendingReceivedCount: 0, firstPendingReceivedId: null });
    });

    it("computes proposeSwapAssignmentId on published Schedules without leaking ineligible colleagues", async () => {
        const f = await setupScheduleSwapFixture();
        const key1 = { serviceId: f.service1.id, ministryId: f.sound.id };
        const byId = (sched: Awaited<ReturnType<typeof getSchedule>>, id: string) =>
            sched.positions.flatMap((p) => p.assignments).find((a) => a.id === id)!;

        // On Schedule 1 (Alice=Operator, Carol=Projection, GuestWithoutLogin=Operator):
        // - Alice can legally swap with Carol (same-Service cross-Position), NEVER with GuestWithoutLogin (no Login & same Position)
        const s1Alice = await getSchedule(f.aliceCtx, key1);
        expect(byId(s1Alice, f.carolAssign.id).proposeSwapAssignmentId).toBe(f.aliceAssign.id);
        expect(byId(s1Alice, f.noLoginAssign.id).proposeSwapAssignmentId).toBeNull();
        expect("proposeSwapAssignmentId" in byId(s1Alice, f.aliceAssign.id)).toBe(false);

        // - Bob (holds Schedule 2 Projection) can legally swap with BOTH Alice (Operator) and Carol (Projection on diff Schedule)
        const s1Bob = await getSchedule(f.bobCtx, key1);
        expect(byId(s1Bob, f.aliceAssign.id).proposeSwapAssignmentId).toBe(f.bobAssign.id);
        expect(byId(s1Bob, f.carolAssign.id).proposeSwapAssignmentId).toBe(f.bobAssign.id);

        // - Dave (holds NO Assignment in Sound) gets null for every colleague
        const s1Dave = await getSchedule(f.daveCtx, key1);
        expect(byId(s1Dave, f.aliceAssign.id).proposeSwapAssignmentId).toBeNull();
        expect(byId(s1Dave, f.carolAssign.id).proposeSwapAssignmentId).toBeNull();

        // Once Alice has a Pending Handover, Bob no longer gets proposeSwapAssignmentId on Alice (only Carol remains)
        await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssign.id,
            requesterSchedulePublishedAt: f.schedule1.publishedAt!.toISOString(),
            recipientPersonId: f.carol.login.personId,
            reason: null,
        });
        const s1BobAfterPending = await getSchedule(f.bobCtx, key1);
        expect(byId(s1BobAfterPending, f.aliceAssign.id).proposeSwapAssignmentId).toBeNull();
        expect(byId(s1BobAfterPending, f.carolAssign.id).proposeSwapAssignmentId).toBe(f.bobAssign.id);
    });
});
