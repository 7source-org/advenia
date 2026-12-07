import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, nameMinistryLeader } from "@/features/ministries/service";
import { updatePreferences } from "@/features/preferences/service";
import { publishNotice, removePerson } from "@/features/privacy/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { acceptSwap, createSwap, refuseSwap, withdrawSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import { instanceAdministrator, queuedJobs } from "@test/db/factories";
import { type NotificationChurch, captureEmails, churchWithTwoMinistries, loginIn, serviceFor } from "@test/db/notifications";
import { deliveryLogQuery, myNotificationsQuery } from "./schemas";
import { deliverNotification, listDeliveryLog, listMyNotifications, resendDeliveryLogEntry } from "./service";

const { sent } = captureEmails();

/** Delivers every currently queued notification e-mail directly (proving no quiet-window dispatch is needed). */
async function deliverQueuedOnly(done: Set<string>) {
    const outcomes = [];
    for (const job of await queuedJobs("notification.deliver")) {
        if (done.has(job.deliveryId)) continue;
        done.add(job.deliveryId);
        outcomes.push(await deliverNotification(job));
    }
    return outcomes;
}

const to = (address: string) => sent.filter((email) => email.to === address);

async function swapSetup(options: { withLeader?: boolean; suffix?: string } = {}) {
    const setup: NotificationChurch = await churchWithTwoMinistries({ requireConsent: false });
    const { church, context, music, welcome } = setup;
    const tag = options.suffix ? `-${options.suffix}` : "";
    const alice = await loginIn(church, "Alice Requester", `alice${tag}@example.com`);
    const bob = await loginIn(church, "Bob Recipient", `bob${tag}@example.com`);
    const carol = await loginIn(church, "Carol Third", `carol${tag}@example.com`);

    // Put Alice, Bob, Carol in Music so Handovers and Swaps both work
    for (const person of [alice, bob, carol]) {
        await addMinistryPerson(context, music.id, { personId: person.person.id });
    }

    let leader: Awaited<ReturnType<typeof loginIn>> | null = null;
    if (options.withLeader) {
        leader = await loginIn(church, "Lia Leader", `lia${tag}@example.com`);
        await nameMinistryLeader(context, music.id, { personId: leader.person.id });
    }

    const s1 = await serviceFor(context, [music.id, welcome.id], "2028-11-04", "Sabbath 1");
    const s2 = await serviceFor(context, [music.id], "2028-11-11", "Sabbath 2");
    const key1 = { serviceId: s1.id, ministryId: music.id };
    const key2 = { serviceId: s2.id, ministryId: music.id };
    const pos = implicitPositionId(music.id);

    await addAssignment(context, key1, { personId: alice.person.id, positionId: pos });
    await addAssignment(context, key2, { personId: bob.person.id, positionId: pos });
    const pub1 = await publishSchedule(context, key1);
    const pub2 = await publishSchedule(context, key2);

    const aliceAssign = pub1.positions[0]!.assignments[0]!;
    const bobAssign = pub2.positions[0]!.assignments[0]!;

    const aliceCtx = await resolveChurchContext(alice.actor, { id: church.id });
    const bobCtx = await resolveChurchContext(bob.actor, { id: church.id });
    const carolCtx = await resolveChurchContext(carol.actor, { id: church.id });
    const leaderCtx = leader ? await resolveChurchContext(leader.actor, { id: church.id }) : null;

    return {
        ...setup,
        alice,
        bob,
        carol,
        leader,
        aliceCtx,
        bobCtx,
        carolCtx,
        leaderCtx,
        s1,
        s2,
        key1,
        key2,
        pub1,
        pub2,
        aliceAssign,
        bobAssign,
    };
}

describe("Swap and Handover Notifications", () => {
    it("sends immediate essential Notifications for request, accept, refuse and withdraw (recipient-only) without quiet window or reason", async () => {
        const f = await swapSetup();
        const done = new Set<string>();

        // Turn reminders OFF for both Alice and Bob — Swap Notifications are essential and still go out
        await updatePreferences(f.alice.actor, { receiveReminders: false });
        await updatePreferences(f.bob.actor, { receiveReminders: false });

        const secretReason = "Private doctor visit reason";
        const req = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssign.id,
            requesterSchedulePublishedAt: f.pub1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssign.id,
            targetSchedulePublishedAt: f.pub2.publishedAt!.toISOString(),
            reason: secretReason,
        });

        // No quiet window: queued immediately in the same transaction
        expect(await deliverQueuedOnly(done)).toEqual(["sent"]);
        expect(to("bob@example.com")).toHaveLength(1);
        expect(to("alice@example.com")).toHaveLength(0);
        const requestEmail = to("bob@example.com")[0]!;
        expect(requestEmail.text).toContain(`/${f.church.slug}/swaps?request=${req.id}`);
        expect(requestEmail.text).not.toContain(secretReason);
        expect(requestEmail.text).not.toContain("/respond/");

        const bobBell = await listMyNotifications(f.bob.actor, myNotificationsQuery.parse({}));
        expect(bobBell.data).toHaveLength(1);
        expect(bobBell.data[0]).toMatchObject({
            kind: "swapRequested",
            swap: {
                requestId: req.id,
                kind: "swap",
                ministry: "Music",
                counterpart: "Alice Requester",
            },
        });
        expect(JSON.stringify(bobBell.data[0])).not.toContain(secretReason);

        // Withdraw: notifies recipient ONLY, never the requester who withdrew
        sent.length = 0;
        await withdrawSwap(f.aliceCtx, req.id);
        expect(await deliverQueuedOnly(done)).toEqual(["sent"]);
        expect(to("bob@example.com")).toHaveLength(1);
        expect(to("alice@example.com")).toHaveLength(0);
        expect(to("bob@example.com")[0]!.text).toContain(`/${f.church.slug}/swaps?request=${req.id}`);
        expect(to("bob@example.com")[0]!.text).not.toContain(secretReason);

        const bobAfterWithdraw = await listMyNotifications(f.bob.actor, myNotificationsQuery.parse({}));
        expect(bobAfterWithdraw.data.map(({ kind }) => kind)).toEqual(["swapWithdrawn", "swapRequested"]);
        const aliceAfterWithdraw = await listMyNotifications(f.alice.actor, myNotificationsQuery.parse({}));
        expect(aliceAfterWithdraw.data).toHaveLength(0);

        // Refuse: notifies requester
        sent.length = 0;
        const req2 = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssign.id,
            requesterSchedulePublishedAt: f.pub1.publishedAt!.toISOString(),
            recipientPersonId: f.bob.person.id,
            reason: secretReason,
        });
        await deliverQueuedOnly(done);
        sent.length = 0;

        await refuseSwap(f.bobCtx, req2.id);
        expect(await deliverQueuedOnly(done)).toEqual(["sent"]);
        expect(to("alice@example.com")).toHaveLength(1);
        expect(to("bob@example.com")).toHaveLength(0);
        expect(to("alice@example.com")[0]!.text).toContain(`/${f.church.slug}/swaps?request=${req2.id}`);
        expect(to("alice@example.com")[0]!.text).not.toContain(secretReason);

        const aliceAfterRefuse = await listMyNotifications(f.alice.actor, myNotificationsQuery.parse({}));
        expect(aliceAfterRefuse.data[0]).toMatchObject({
            kind: "swapRefused",
            swap: { requestId: req2.id, kind: "handover", ministry: "Music", counterpart: "Bob Recipient" },
        });
    });

    it("routes swapCompleted to Ministry leaders with Church-administrator fallback, excluding both parties, and voids competing requests notifying only the non-causing party", async () => {
        const f = await swapSetup({ withLeader: true });
        const done = new Set<string>();

        // Put Carol on a second Position/Assignment on Sabbath 1 so both Alice and Carol can propose competing Handovers to Bob
        await addAssignment(f.context, f.key1, { personId: f.carol.person.id, positionId: implicitPositionId(f.music.id) });
        const pub1Updated = await publishSchedule(f.context, f.key1);
        const carolAssign = pub1Updated.positions[0]!.assignments.find((a) => a.person?.personId === f.carol.person.id)!;

        // Two competing Handovers targeting Bob on the same (scheduleId, positionId)
        const h1 = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssign.id,
            requesterSchedulePublishedAt: pub1Updated.publishedAt!.toISOString(),
            recipientPersonId: f.bob.person.id,
            reason: "Alice reason",
        });
        const h2 = await createSwap(f.carolCtx, {
            kind: "handover",
            requesterAssignmentId: carolAssign.id,
            requesterSchedulePublishedAt: pub1Updated.publishedAt!.toISOString(),
            recipientPersonId: f.bob.person.id,
            reason: "Carol reason",
        });
        await deliverQueuedOnly(done);
        sent.length = 0;

        // Bob accepts h1 -> Alice gets swapAccepted, Lia (Ministry leader) gets swapCompleted (NOT admin), Carol gets swapVoided (NOT Bob!)
        await acceptSwap(f.bobCtx, h1.id);
        await deliverQueuedOnly(done);

        expect(to("alice@example.com")).toHaveLength(1);
        expect(to("alice@example.com")[0]!.text).toContain(`/${f.church.slug}/swaps?request=${h1.id}`);
        expect(to("alice@example.com")[0]!.text).not.toContain("Alice reason");

        // Bob (accepter) gets neither swapAccepted nor swapVoided
        expect(to("bob@example.com")).toHaveLength(0);

        // Lia (Ministry leader) gets swapCompleted; Church admin does NOT because Music has an active leader
        expect(to("lia@example.com")).toHaveLength(1);
        expect(to("lia@example.com")[0]!.text).toContain(`/${f.church.slug}/swaps?request=${h1.id}`);
        expect(to("lia@example.com")[0]!.text).not.toContain("Alice reason");

        // Carol gets swapVoided with positionAlreadyFilled (Bob excluded as causing accepter)
        expect(to("carol@example.com")).toHaveLength(1);
        expect(to("carol@example.com")[0]!.text).toContain(`/${f.church.slug}/swaps?request=${h2.id}`);
        expect(to("carol@example.com")[0]!.text).not.toContain("Carol reason");

        const carolNotifs = await listMyNotifications(f.carol.actor, myNotificationsQuery.parse({}));
        expect(carolNotifs.data[0]).toMatchObject({
            kind: "swapVoided",
            swap: {
                requestId: h2.id,
                kind: "handover",
                ministry: "Music",
                counterpart: "Bob Recipient",
                voidReason: "positionAlreadyFilled",
            },
        });

        const liaNotifs = await listMyNotifications(f.leader!.actor, myNotificationsQuery.parse({}));
        expect(liaNotifs.data[0]).toMatchObject({
            kind: "swapCompleted",
            swap: {
                requestId: h1.id,
                kind: "handover",
                ministry: "Music",
                requester: "Alice Requester",
                recipient: "Bob Recipient",
            },
        });

        // Fallback to Church administrator when Ministry has NO leaders, excluding parties
        const fNoLeader = await swapSetup({ withLeader: false, suffix: "noleader" });
        const done2 = new Set<string>();
        const adminEmail = (await db.user.findUniqueOrThrow({ where: { id: fNoLeader.context.actor.userId }, select: { email: true } }))
            .email;
        const swap = await createSwap(fNoLeader.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: fNoLeader.aliceAssign.id,
            requesterSchedulePublishedAt: fNoLeader.pub1.publishedAt!.toISOString(),
            targetAssignmentId: fNoLeader.bobAssign.id,
            targetSchedulePublishedAt: fNoLeader.pub2.publishedAt!.toISOString(),
            reason: null,
        });
        await deliverQueuedOnly(done2);
        sent.length = 0;

        await acceptSwap(fNoLeader.bobCtx, swap.id);
        await deliverQueuedOnly(done2);
        expect(to(adminEmail)).toHaveLength(1);
        const adminNotifs = await listMyNotifications(fNoLeader.context.actor, myNotificationsQuery.parse({}));
        expect(adminNotifs.data[0]).toMatchObject({ kind: "swapCompleted", swap: { requestId: swap.id } });

        // When the Ministry's only leader IS one of the two parties, they are excluded from swapCompleted (and no fallback to admin)
        const fLeaderParty = await swapSetup({ withLeader: false, suffix: "party" });
        const done3 = new Set<string>();
        await nameMinistryLeader(fLeaderParty.context, fLeaderParty.music.id, { personId: fLeaderParty.alice.person.id });
        const adminEmail3 = (await db.user.findUniqueOrThrow({ where: { id: fLeaderParty.context.actor.userId }, select: { email: true } }))
            .email;
        const swap3 = await createSwap(fLeaderParty.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: fLeaderParty.aliceAssign.id,
            requesterSchedulePublishedAt: fLeaderParty.pub1.publishedAt!.toISOString(),
            recipientPersonId: fLeaderParty.bob.person.id,
            reason: null,
        });
        await deliverQueuedOnly(done3);
        sent.length = 0;

        await acceptSwap(fLeaderParty.bobCtx, swap3.id);
        await deliverQueuedOnly(done3);
        // Alice gets ONLY swapAccepted (1 email), NOT swapCompleted; admin gets nothing
        expect(to("alice-party@example.com")).toHaveLength(1);
        expect(to(adminEmail3)).toHaveLength(0);
        const aliceNotifs3 = await listMyNotifications(fLeaderParty.alice.actor, myNotificationsQuery.parse({}));
        expect(aliceNotifs3.data.map(({ kind }) => kind)).toEqual(["swapAccepted"]);
    });

    it("excludes deactivated and awaiting-Consent parties from swapVoided, translates pt-BR and es-419, and anonymises names on Removal", async () => {
        const f = await swapSetup({ withLeader: true });
        const done = new Set<string>();

        // Put Carol and Dan on Sabbath 1 so Alice, Carol and Dan can have competing Handovers to Bob
        const dan = await loginIn(f.church, "Dan Fourth", "dan@example.com");
        await addMinistryPerson(f.context, f.music.id, { personId: dan.person.id });
        const danCtx = await resolveChurchContext(dan.actor, { id: f.church.id });
        await addAssignment(f.context, f.key1, { personId: f.carol.person.id, positionId: implicitPositionId(f.music.id) });
        await addAssignment(f.context, f.key1, { personId: dan.person.id, positionId: implicitPositionId(f.music.id) });
        const pub1Updated = await publishSchedule(f.context, f.key1);
        const carolAssign = pub1Updated.positions[0]!.assignments.find((a) => a.person?.personId === f.carol.person.id)!;
        const danAssign = pub1Updated.positions[0]!.assignments.find((a) => a.person?.personId === dan.person.id)!;

        // Set Alice to pt-BR and Bob to es-419 to verify translated glossary terms in e-mails
        await updatePreferences(f.alice.actor, { locale: "pt-BR" });
        await updatePreferences(f.bob.actor, { locale: "es-419" });

        const h1 = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssign.id,
            requesterSchedulePublishedAt: pub1Updated.publishedAt!.toISOString(),
            recipientPersonId: f.bob.person.id,
            reason: null,
        });
        await createSwap(f.carolCtx, {
            kind: "handover",
            requesterAssignmentId: carolAssign.id,
            requesterSchedulePublishedAt: pub1Updated.publishedAt!.toISOString(),
            recipientPersonId: f.bob.person.id,
            reason: null,
        });
        await createSwap(danCtx, {
            kind: "handover",
            requesterAssignmentId: danAssign.id,
            requesterSchedulePublishedAt: pub1Updated.publishedAt!.toISOString(),
            recipientPersonId: f.bob.person.id,
            reason: null,
        });
        await deliverQueuedOnly(done);
        expect(to("bob@example.com")[0]!.subject).toContain("solicitud de traspaso");

        // Give Consent to Alice, Bob, Carol and Lia (leaving Dan awaiting Consent), turn Require consent ON
        // (which voids Dan's handover without notifying Dan), and directly mark Carol inactive before Bob accepts h1:
        // Carol's competing Handover voids with positionAlreadyFilled, and NEITHER Carol nor Dan receives swapVoided.
        await publishNotice(f.context, {});
        await db.link.updateMany({
            where: {
                churchId: f.church.id,
                personId: { in: [f.alice.person.id, f.bob.person.id, f.carol.person.id, f.leader!.person.id] },
            },
            data: { consentState: "given", consentVersion: 1 },
        });
        await db.link.update({
            where: { personId_churchId: { personId: dan.person.id, churchId: f.church.id } },
            data: { consentState: "pending" },
        });
        await updateChurch(f.context.actor, f.church.id, { requireConsent: true });
        await db.link.update({
            where: { personId_churchId: { personId: f.carol.person.id, churchId: f.church.id } },
            data: { active: false },
        });
        await deliverQueuedOnly(done);
        sent.length = 0;

        await acceptSwap(f.bobCtx, h1.id);
        await deliverQueuedOnly(done);
        expect(to("carol@example.com")).toHaveLength(0);
        expect(to("dan@example.com")).toHaveLength(0);
        expect((await listMyNotifications(dan.actor, myNotificationsQuery.parse({}))).data).toHaveLength(0);
        expect(to("alice@example.com")[0]!.subject).toContain("seu repasse foi aceito");

        // Removing Bob anonymises Bob's display name in Alice's swapAccepted and Lia's swapCompleted Notifications
        await removePerson(f.context, f.bob.person.id, { confirmation: "Bob Recipient" });
        const aliceNotif = (await listMyNotifications(f.alice.actor, myNotificationsQuery.parse({}))).data[0]!;
        expect(aliceNotif.swap?.counterpart).toBeNull();
        expect(JSON.stringify(aliceNotif)).not.toContain("Bob Recipient");

        const liaNotif = (await listMyNotifications(f.leader!.actor, myNotificationsQuery.parse({}))).data[0]!;
        expect(liaNotif.swap?.recipient).toBeNull();
        expect(liaNotif.swap?.requester).toBe("Alice Requester");
        expect(JSON.stringify(liaNotif)).not.toContain("Bob Recipient");
    });

    it("sends Guardian e-mail copies without app links, including guardian-only swapAccepted when a minor accepts", async () => {
        const f = await swapSetup();
        const done = new Set<string>();

        // Make Bob a minor with a Login and Guardian e-mail
        await db.link.update({
            where: { personId_churchId: { personId: f.bob.person.id, churchId: f.church.id } },
            data: { guardianName: "Bob Parent", guardianEmail: "bob-parent@example.com" },
        });

        const req = await createSwap(f.aliceCtx, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssign.id,
            requesterSchedulePublishedAt: f.pub1.publishedAt!.toISOString(),
            recipientPersonId: f.bob.person.id,
            reason: "Do not leak",
        });
        await deliverQueuedOnly(done);

        // Both Bob and Bob's Guardian receive swapRequested; Guardian copy has NO app link
        expect(to("bob@example.com")).toHaveLength(1);
        expect(to("bob-parent@example.com")).toHaveLength(1);
        expect(to("bob@example.com")[0]!.text).toContain(`/${f.church.slug}/swaps?request=${req.id}`);
        expect(to("bob-parent@example.com")[0]!.text).toContain("Guardian of Bob Recipient");
        expect(to("bob-parent@example.com")[0]!.text).not.toContain(`/${f.church.slug}`);
        expect(to("bob-parent@example.com")[0]!.text).not.toContain("Do not leak");

        // Now Bob (minor) accepts the Handover:
        // - Alice receives swapAccepted
        // - Bob receives NO email and NO in-app swapAccepted
        // - Bob's Guardian receives a guardian-only swapAccepted (userId: null, no app link)
        sent.length = 0;
        await acceptSwap(f.bobCtx, req.id);
        await deliverQueuedOnly(done);

        expect(to("alice@example.com")).toHaveLength(1);
        expect(to("bob@example.com")).toHaveLength(0);
        expect(to("bob-parent@example.com")).toHaveLength(1);
        expect(to("bob-parent@example.com")[0]!.text).toContain("Guardian of Bob Recipient");
        expect(to("bob-parent@example.com")[0]!.text).not.toContain(`/${f.church.slug}`);

        // Verify Bob's in-app notifications contain ONLY swapRequested, NOT swapAccepted
        const bobBell = await listMyNotifications(f.bob.actor, myNotificationsQuery.parse({}));
        expect(bobBell.data.map(({ kind }) => kind)).toEqual(["swapRequested"]);

        // Verify the guardian-only swapAccepted row has userId: null and only a single guardian email delivery
        const minorAccepted = await db.notification.findMany({
            where: { churchId: f.church.id, personId: f.bob.person.id, kind: "swapAccepted" },
            include: { deliveries: true },
        });
        expect(minorAccepted).toHaveLength(1);
        expect(minorAccepted[0]!.userId).toBeNull();
        expect(minorAccepted[0]!.deliveries).toHaveLength(1);
        expect(minorAccepted[0]!.deliveries[0]).toMatchObject({
            channel: "email",
            recipient: "guardian",
            address: "bob-parent@example.com",
            status: "sent",
        });
    });

    it("records every Swap Notification in the Ministry-scoped Delivery log with canResend: false and rejects resend", async () => {
        const f = await swapSetup({ withLeader: true });
        const done = new Set<string>();
        const welcomeLeader = await loginIn(f.church, "Wanda Welcome", "wanda@example.com");
        await nameMinistryLeader(f.context, f.welcome.id, { personId: welcomeLeader.person.id });
        const welcomeLeaderCtx = await resolveChurchContext(welcomeLeader.actor, { id: f.church.id });

        const req = await createSwap(f.aliceCtx, {
            kind: "swap",
            requesterAssignmentId: f.aliceAssign.id,
            requesterSchedulePublishedAt: f.pub1.publishedAt!.toISOString(),
            targetAssignmentId: f.bobAssign.id,
            targetSchedulePublishedAt: f.pub2.publishedAt!.toISOString(),
            reason: null,
        });
        await deliverQueuedOnly(done);
        await acceptSwap(f.bobCtx, req.id);
        await deliverQueuedOnly(done);

        // Church admin sees swapRequested, swapAccepted, swapCompleted with canResend: false and Music ministry
        const adminLog = await listDeliveryLog(f.context, deliveryLogQuery.parse({ ministryId: f.music.id }));
        const swapEntries = adminLog.data.filter((e) => e.kind.startsWith("swap"));
        expect(swapEntries.length).toBeGreaterThanOrEqual(6); // email + inApp for swapRequested, swapAccepted, swapCompleted
        expect(swapEntries.every((e) => e.canResend === false)).toBe(true);
        expect(swapEntries.every((e) => e.ministries.some((m) => m.id === f.music.id))).toBe(true);

        // Music leader sees them (without addresses), canResend: false; Welcome leader sees none
        const musicLeaderLog = await listDeliveryLog(f.leaderCtx!, deliveryLogQuery.parse({}));
        expect(musicLeaderLog.data.filter((e) => e.kind.startsWith("swap")).length).toBe(swapEntries.length);
        expect(musicLeaderLog.data.every((e) => e.recipient.address === null && e.canResend === false)).toBe(true);

        const welcomeLeaderLog = await listDeliveryLog(welcomeLeaderCtx, deliveryLogQuery.parse({}));
        expect(welcomeLeaderLog.data.filter((e) => e.kind.startsWith("swap"))).toHaveLength(0);

        // Instance admin reads read-only
        const inst = await instanceAdministrator();
        const instCtx = await resolveChurchContext(inst.actor, { id: f.church.id });
        const instLog = await listDeliveryLog(instCtx, deliveryLogQuery.parse({ ministryId: f.music.id }));
        expect(instLog.data.filter((e) => e.kind.startsWith("swap")).length).toBe(swapEntries.length);
        expect(instLog.data.every((e) => e.canResend === false)).toBe(true);

        // API rejects resend on a Swap Notification with 409 NOT_RESENDABLE
        await expect(resendDeliveryLogEntry(f.context, swapEntries[0]!.id)).rejects.toMatchObject({
            status: 409,
            code: "NOT_RESENDABLE",
        });
        await expect(resendDeliveryLogEntry(f.leaderCtx!, swapEntries[0]!.id)).rejects.toMatchObject({
            status: 409,
            code: "NOT_RESENDABLE",
        });
    });
});
