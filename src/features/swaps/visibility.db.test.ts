import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, deleteMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { addAssignment, publishSchedule, removeSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService } from "@/features/services/service";
import { db } from "@/lib/db";
import { administeredChurch, apiKeyActorFor, instanceAdministrator, linkLogin, regularLogin } from "@test/db/factories";
import { listSwapsQuery } from "./schemas";
import { acceptSwap, createSwap, getSwap, listSwaps, listSwapsOversightMinistries, refuseSwap, withdrawSwap } from "./service";

async function setupVisibilityFixture() {
    const { church, context: adminCtx } = await administeredChurch();
    await updateChurch(adminCtx.actor, church.id, { requireConsent: false });
    const admin = await resolveChurchContext(adminCtx.actor, { id: church.id });

    const sound = await createMinistry(admin, { name: "Sound", icon: "audio-lines", description: null });
    const music = await createMinistry(admin, { name: "Music", icon: "music", description: null });
    const operator = await createPosition(admin, sound.id, { name: "Operator", defaultCoverage: 1 });
    const projection = await createPosition(admin, sound.id, { name: "Projection", defaultCoverage: 1 });

    const alice = await regularLogin({ name: "Alice" });
    const bob = await regularLogin({ name: "Bob" });
    const carol = await regularLogin({ name: "Carol" });
    const soundLeader = await regularLogin({ name: "Sound Leader" });
    const musicLeader = await regularLogin({ name: "Music Leader" });
    const instAdmin = await instanceAdministrator();

    const aliceLink = await linkLogin(alice.login, church);
    const bobLink = await linkLogin(bob.login, church);
    await linkLogin(carol.login, church);
    await linkLogin(soundLeader.login, church);
    await linkLogin(musicLeader.login, church);

    await nameMinistryLeader(admin, sound.id, { personId: soundLeader.login.personId });
    await nameMinistryLeader(admin, music.id, { personId: musicLeader.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: alice.login.personId });
    await addMinistryPerson(admin, sound.id, { personId: bob.login.personId });
    await addMinistryPerson(admin, music.id, { personId: carol.login.personId });

    const service1 = await createService(admin, {
        name: "Sabbath morning 1",
        localDate: "2028-07-01",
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
        localDate: "2028-07-08",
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
    const s1Sound = await publishSchedule(admin, { serviceId: service1.id, ministryId: sound.id });

    await addAssignment(
        admin,
        { serviceId: service2.id, ministryId: sound.id },
        { personId: bob.login.personId, positionId: projection.id },
    );
    const s2Sound = await publishSchedule(admin, { serviceId: service2.id, ministryId: sound.id });

    await addAssignment(
        admin,
        { serviceId: service1.id, ministryId: music.id },
        { personId: carol.login.personId, positionId: implicitPositionId(music.id) },
    );
    await addMinistryPerson(admin, music.id, { personId: bob.login.personId });
    const s1Music = await publishSchedule(admin, { serviceId: service1.id, ministryId: music.id });

    const aliceAssign = s1Sound.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;
    const bobAssign = s2Sound.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === bob.login.personId)!;
    const carolAssign = s1Music.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === carol.login.personId)!;

    const aliceCtx = await resolveChurchContext(alice.actor, { id: church.id });
    const bobCtx = await resolveChurchContext(bob.actor, { id: church.id });
    const carolCtx = await resolveChurchContext(carol.actor, { id: church.id });
    const soundLeaderCtx = await resolveChurchContext(soundLeader.actor, { id: church.id });
    const musicLeaderCtx = await resolveChurchContext(musicLeader.actor, { id: church.id });
    const instAdminCtx = await resolveChurchContext(instAdmin.actor, { id: church.id });

    const soundSwap = await createSwap(aliceCtx, {
        kind: "swap",
        requesterAssignmentId: aliceAssign.id,
        requesterSchedulePublishedAt: s1Sound.publishedAt!.toISOString(),
        targetAssignmentId: bobAssign.id,
        targetSchedulePublishedAt: s2Sound.publishedAt!.toISOString(),
        reason: "Family trip out of town",
    });

    const musicHandover = await createSwap(carolCtx, {
        kind: "handover",
        requesterAssignmentId: carolAssign.id,
        requesterSchedulePublishedAt: s1Music.publishedAt!.toISOString(),
        recipientPersonId: bob.login.personId,
        reason: "Doctor appointment",
    });

    return {
        church,
        admin,
        sound,
        music,
        service1,
        service2,
        alice,
        bob,
        carol,
        soundLeader,
        musicLeader,
        instAdmin,
        aliceLink,
        bobLink,
        aliceCtx,
        bobCtx,
        carolCtx,
        soundLeaderCtx,
        musicLeaderCtx,
        instAdminCtx,
        soundSwap,
        musicHandover,
    };
}

describe("Swaps and Handovers — leadership view and visibility boundaries", () => {
    it("enforces all 5 viewer roles, scope/ministryId filters, reason omission for Instance admin, and 403 read-only mutations", async () => {
        const f = await setupVisibilityFixture();

        // 1. Plain linked Person (Alice): sees own swap with reason, denied oversight scopes and other people's requests
        const aliceList = await listSwaps(f.aliceCtx, listSwapsQuery.parse({ scope: "mine" }));
        expect(aliceList.data).toHaveLength(1);
        expect(aliceList.oversightMinistries).toEqual([]);
        expect(aliceList.data[0]).toMatchObject({ id: f.soundSwap.id, reason: "Family trip out of town", role: "requester" });
        await expect(listSwaps(f.aliceCtx, listSwapsQuery.parse({ scope: "ministry" }))).rejects.toMatchObject({ status: 403 });
        await expect(listSwaps(f.aliceCtx, listSwapsQuery.parse({ scope: "church" }))).rejects.toMatchObject({ status: 403 });
        await expect(getSwap(f.aliceCtx, f.musicHandover.id)).rejects.toMatchObject({ status: 404, code: "SWAP_NOT_FOUND" });
        await expect(acceptSwap(f.aliceCtx, f.musicHandover.id)).rejects.toMatchObject({ status: 404, code: "SWAP_NOT_FOUND" });

        // 2. Same-Ministry leader (Sound Leader): sees Sound swaps with reason, denied Music and church scope
        expect(await listSwapsOversightMinistries(f.soundLeaderCtx)).toEqual([{ ministryId: f.sound.id, name: "Sound" }]);
        const leaderList = await listSwaps(f.soundLeaderCtx, listSwapsQuery.parse({ scope: "ministry" }));
        expect(leaderList.oversightMinistries).toEqual([{ ministryId: f.sound.id, name: "Sound" }]);
        expect(leaderList.data.map((r) => r.id)).toEqual([f.soundSwap.id]);
        expect(leaderList.data[0]).toMatchObject({
            reason: "Family trip out of town",
            role: null,
            canAccept: false,
            canRefuse: false,
            canWithdraw: false,
        });
        const leaderDetail = await getSwap(f.soundLeaderCtx, f.soundSwap.id);
        expect(leaderDetail).toMatchObject({ reason: "Family trip out of town", role: null });
        expect(leaderDetail.conflicts).toBeUndefined();

        await expect(
            listSwaps(f.soundLeaderCtx, listSwapsQuery.parse({ scope: "ministry", ministryId: f.music.id })),
        ).rejects.toMatchObject({ status: 403 });
        await expect(listSwaps(f.soundLeaderCtx, listSwapsQuery.parse({ scope: "church" }))).rejects.toMatchObject({ status: 403 });
        await expect(getSwap(f.soundLeaderCtx, f.musicHandover.id)).rejects.toMatchObject({ status: 404, code: "SWAP_NOT_FOUND" });

        // Read-only enforcement: non-party leader gets 403 on accept, refuse and withdraw
        await expect(acceptSwap(f.soundLeaderCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
        await expect(refuseSwap(f.soundLeaderCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
        await expect(withdrawSwap(f.soundLeaderCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_REQUESTER" });

        // 3. Other-Ministry leader (Music Leader): sees Music only, gets 404 on Sound's request
        const musicLeaderList = await listSwaps(f.musicLeaderCtx, listSwapsQuery.parse({ scope: "ministry" }));
        expect(musicLeaderList.data.map((r) => r.id)).toEqual([f.musicHandover.id]);
        expect(musicLeaderList.data[0]).toMatchObject({ reason: "Doctor appointment", role: null });
        await expect(getSwap(f.musicLeaderCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 404, code: "SWAP_NOT_FOUND" });
        await expect(acceptSwap(f.musicLeaderCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 404, code: "SWAP_NOT_FOUND" });

        // 4. Church administrator: sees all requests across Church (filterable by ministryId) WITH reason, read-only (403 on mutations)
        expect((await listSwapsOversightMinistries(f.admin)).map((m) => m.name)).toEqual(["Music", "Sound"]);
        const adminAll = await listSwaps(f.admin, listSwapsQuery.parse({ scope: "church" }));
        expect(adminAll.data.map((r) => r.id).toSorted()).toEqual([f.musicHandover.id, f.soundSwap.id].toSorted());
        expect(adminAll.data.find((r) => r.id === f.soundSwap.id)?.reason).toBe("Family trip out of town");
        expect(adminAll.data.find((r) => r.id === f.musicHandover.id)?.reason).toBe("Doctor appointment");

        const adminSoundOnly = await listSwaps(f.admin, listSwapsQuery.parse({ scope: "church", ministryId: f.sound.id }));
        expect(adminSoundOnly.data.map((r) => r.id)).toEqual([f.soundSwap.id]);

        await expect(acceptSwap(f.admin, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
        await expect(refuseSwap(f.admin, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
        await expect(withdrawSwap(f.admin, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_REQUESTER" });

        // 5. Instance administrator: sees all requests across Church WITHOUT reason (omitted on both list & detail), 403 on mutations
        const instList = await listSwaps(f.instAdminCtx, listSwapsQuery.parse({ scope: "church" }));
        expect(instList.data.map((r) => r.id).toSorted()).toEqual([f.musicHandover.id, f.soundSwap.id].toSorted());
        for (const item of instList.data) {
            expect("reason" in item).toBe(false);
            expect(item.canAccept).toBe(false);
            expect(item.canRefuse).toBe(false);
            expect(item.canWithdraw).toBe(false);
        }
        const instDetail = await getSwap(f.instAdminCtx, f.soundSwap.id);
        expect("reason" in instDetail).toBe(false);
        expect(instDetail.role).toBeNull();

        await expect(acceptSwap(f.instAdminCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
        await expect(refuseSwap(f.instAdminCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
        await expect(withdrawSwap(f.instAdminCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_REQUESTER" });
    });

    it("keeps historical requests readable after Ministry, Schedule and Service deletion/cancellation, and masks awaiting-Consent names per viewer", async () => {
        const f = await setupVisibilityFixture();

        // Accept the Sound Swap so it becomes historical
        await acceptSwap(f.bobCtx, f.soundSwap.id);

        // Turn Require consent ON and mark Bob as awaiting Consent ("pending")
        await updateChurch(f.admin.actor, f.church.id, { requireConsent: true });
        await db.link.update({
            where: { id: f.aliceLink.id },
            data: { consentState: "given", consentDate: new Date(), consentVersion: 1 },
        });
        await db.link.update({ where: { id: f.bobLink.id }, data: { consentState: "pending" } });

        const aliceFresh = await resolveChurchContext(f.alice.actor, { id: f.church.id });
        const bobFresh = await resolveChurchContext(f.bob.actor, { id: f.church.id });
        const leaderFresh = await resolveChurchContext(f.soundLeader.actor, { id: f.church.id });
        const adminFresh = await resolveChurchContext(f.admin.actor, { id: f.church.id });
        const instFresh = await resolveChurchContext(f.instAdmin.actor, { id: f.church.id });

        // Bob (self) sees his own name
        const bobView = await getSwap(bobFresh, f.soundSwap.id);
        expect(bobView.recipient?.name).toBe("Bob");
        expect(bobView.recipientAwaitingConsent).toBe(true);

        // Sound Ministry leader and Church administrator see Bob's name (Schedule visibility rule)
        expect((await getSwap(leaderFresh, f.soundSwap.id)).recipient?.name).toBe("Bob");
        expect((await getSwap(adminFresh, f.soundSwap.id)).recipient?.name).toBe("Bob");

        // Alice (the other party) and Instance administrator get Bob masked (null + awaitingConsent: true)
        const aliceView = await getSwap(aliceFresh, f.soundSwap.id);
        expect(aliceView.recipient).toBeNull();
        expect(aliceView.recipientAwaitingConsent).toBe(true);
        expect(aliceView.requester?.name).toBe("Alice");
        expect(aliceView.requesterAwaitingConsent).toBe(false);

        const instView = await getSwap(instFresh, f.soundSwap.id);
        expect(instView.recipient).toBeNull();
        expect(instView.recipientAwaitingConsent).toBe(true);
        expect("reason" in instView).toBe(false);

        // Also check list masking for Alice and Instance admin
        const aliceList = await listSwaps(aliceFresh, listSwapsQuery.parse({ scope: "mine" }));
        expect(aliceList.data[0]).toMatchObject({ id: f.soundSwap.id, recipient: null, recipientAwaitingConsent: true });

        // Cancel Service 1, remove Schedule 2, logically delete Service 2 and Sound Ministry -> history stays readable!
        await changeServiceStatus(adminFresh, f.service1.id, "cancel");
        await removeSchedule(adminFresh, { serviceId: f.service2.id, ministryId: f.sound.id });
        await db.service.update({ where: { id: f.service2.id }, data: { deletedAt: new Date() } });
        await db.servicePosition.updateMany({ where: { ministryId: f.sound.id }, data: { deletedAt: new Date() } });
        await deleteMinistry(adminFresh, f.sound.id);

        // Parties, Church admin and Instance admin can still read the historical request (detail and list)
        const partyAfter = await getSwap(aliceFresh, f.soundSwap.id);
        expect(partyAfter).toMatchObject({
            id: f.soundSwap.id,
            status: "accepted",
            ministry: { ministryId: f.sound.id, name: "Sound" },
            requesterAssignment: { positionName: "Operator", service: { id: f.service1.id, status: "cancelled" } },
            targetAssignment: { positionName: "Projection", service: { id: f.service2.id } },
        });
        const adminAfter = await listSwaps(adminFresh, listSwapsQuery.parse({ scope: "church", ministryId: f.sound.id }));
        expect(adminAfter.data.map((r) => r.id)).toEqual([f.soundSwap.id]);
        expect(adminAfter.oversightMinistries.some((m) => m.ministryId === f.sound.id)).toBe(true);
        const instAfter = await getSwap(instFresh, f.soundSwap.id);
        expect(instAfter.id).toBe(f.soundSwap.id);
        expect("reason" in instAfter).toBe(false);
        expect((await listSwapsOversightMinistries(adminFresh)).some((m) => m.ministryId === f.sound.id)).toBe(true);
    });

    it("enforces owner permissions and reason omission through API key actors", async () => {
        const f = await setupVisibilityFixture();

        const leaderKey = apiKeyActorFor(f.soundLeader.login, ["read"]);
        const leaderKeyCtx = await resolveChurchContext(leaderKey, { id: f.church.id });
        const leaderKeyList = await listSwaps(leaderKeyCtx, listSwapsQuery.parse({ scope: "ministry" }));
        expect(leaderKeyList.data).toMatchObject([{ id: f.soundSwap.id, reason: "Family trip out of town" }]);
        await expect(listSwaps(leaderKeyCtx, listSwapsQuery.parse({ scope: "church" }))).rejects.toMatchObject({ status: 403 });

        const instKey = apiKeyActorFor(f.instAdmin.login, ["read"]);
        const instKeyCtx = await resolveChurchContext(instKey, { id: f.church.id });
        const instKeyList = await listSwaps(instKeyCtx, listSwapsQuery.parse({ scope: "church" }));
        expect(instKeyList.data).toHaveLength(2);
        for (const item of instKeyList.data) {
            expect("reason" in item).toBe(false);
        }

        const adminWriteKey = apiKeyActorFor({ id: f.admin.actor.userId, role: f.admin.actor.role }, ["read", "write"]);
        const adminWriteCtx = await resolveChurchContext(adminWriteKey, { id: f.church.id });
        await expect(acceptSwap(adminWriteCtx, f.soundSwap.id)).rejects.toMatchObject({ status: 403, code: "SWAP_NOT_RECIPIENT" });
    });
});
