import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson } from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { getResponseLink } from "@/features/response-links/service";
import { addAssignment, getSchedule, moveAssignment, publishSchedule, resendAssignmentNotification } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, updateService } from "@/features/services/service";
import { acceptSwap, createSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import { queuedJobs } from "@test/db/factories";
import {
    type NotificationChurch,
    at,
    captureEmails,
    churchWithTwoMinistries,
    dispatchAndDeliver,
    loginIn,
    serviceFor,
} from "@test/db/notifications";
import { runDueReminders } from "./reminders";
import { MAX_DELIVERY_ATTEMPTS } from "./schemas";
import { deliverNotification, runDueNotifications } from "./service";

const { sent, failing } = captureEmails();
const to = (address: string) => sent.filter((email) => email.to === address);

async function deliverAllQueued(done: Set<string>) {
    for (const job of await queuedJobs("notification.deliver")) {
        if (done.has(job.deliveryId)) continue;
        done.add(job.deliveryId);
        for (let attempt = 0; attempt < MAX_DELIVERY_ATTEMPTS; attempt += 1) {
            const outcome = await deliverNotification(job).catch(() => "retry");
            if (outcome !== "retry") break;
        }
    }
}

const assignmentOf = async (context: NotificationChurch["context"], key: { serviceId: string; ministryId: string }, personId: string) =>
    (await getSchedule(context, key)).positions
        .flatMap(({ assignments }) => assignments)
        .find(({ person }) => person?.personId === personId)!;

describe("Swap and Handover acceptance handoff — pending edits, Reminders, future changes and notNotified", () => {
    it("strips old Assignment ids from open quiet-window PendingNotifications without disturbing unrelated Assignments", async () => {
        const setup = await churchWithTwoMinistries({ requireConsent: false });
        const { church, context, music, welcome } = setup;
        const alice = await loginIn(church, "Alice", "alice@example.com");
        const bob = await loginIn(church, "Bob", "bob@example.com");
        await addMinistryPerson(context, music.id, { personId: bob.person.id });

        const soundPos1 = await createPosition(context, music.id, { name: "Keys", defaultCoverage: 1 });
        const soundPos2 = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });

        // Two Services: S1 (where Alice will be moved inside quiet window then hand over to Bob) and S2 (unrelated)
        const s1 = await serviceFor(context, [music.id], "2028-11-04", "Sabbath 1", {
            [music.id]: [soundPos1.id, soundPos2.id],
        });
        const s2 = await serviceFor(context, [welcome.id], "2028-11-11", "Sabbath 2");
        const key1 = { serviceId: s1.id, ministryId: music.id };
        const key2 = { serviceId: s2.id, ministryId: welcome.id };

        await addAssignment(context, key1, { personId: alice.person.id, positionId: soundPos1.id });
        const pub1 = await publishSchedule(context, key1);
        const aliceAssign1 = pub1.positions.flatMap((p) => p.assignments)[0]!;

        // Initial notification goes out at 12:11
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        sent.length = 0;

        // At 12:20, leader moves Alice on S1 (creating an open quiet-window PendingNotification)
        // AND publishes an unrelated Welcome Assignment for Alice on S2 in the same quiet window.
        at("2028-10-15T12:20:00Z");
        await moveAssignment(context, key1, aliceAssign1.id, { positionId: soundPos2.id });
        await addAssignment(context, key2, { personId: alice.person.id, positionId: implicitPositionId(welcome.id) });
        await publishSchedule(context, key2);

        // At 12:22 (inside the 10-minute quiet window!), Alice proposes a Handover to Bob and Bob accepts
        at("2028-10-15T12:22:00Z");
        const freshSchedule1 = await getSchedule(context, key1);
        const aliceCtx = await resolveChurchContext(alice.actor, { id: church.id });
        const bobCtx = await resolveChurchContext(bob.actor, { id: church.id });
        const handover = await createSwap(aliceCtx, {
            kind: "handover",
            requesterAssignmentId: aliceAssign1.id,
            requesterSchedulePublishedAt: freshSchedule1.publishedAt!.toISOString(),
            recipientPersonId: bob.person.id,
            reason: null,
        });
        await acceptSwap(bobCtx, handover.id);

        // Deliver the immediate Swap notifications first and clear sent buffer
        await dispatchAndDeliver();
        sent.length = 0;

        // Now close the quiet window at 12:35: Alice MUST receive ONLY the unrelated Welcome Assignment on S2,
        // and NEVER a misleading "removed" or "changed" e-mail about S1!
        at("2028-10-15T12:35:00Z");
        await dispatchAndDeliver();

        const aliceScheduleEmails = to("alice@example.com");
        expect(aliceScheduleEmails).toHaveLength(1);
        expect(aliceScheduleEmails[0]!.text).toContain("Sabbath 2");
        expect(aliceScheduleEmails[0]!.text).not.toContain("Sabbath 1");
        expect(aliceScheduleEmails[0]!.text).not.toContain("Removed");
        expect(to("bob@example.com")).toHaveLength(0);
    });

    it("stops old Reminders, fires incoming Reminders respecting 12-hour buffer and SentReminder deduplication, and sends future reschedule/cancellation Notifications to the new holders", async () => {
        const setup = await churchWithTwoMinistries({ requireConsent: false });
        const { church, context, music, welcome } = setup;
        await updateChurch(context.actor, church.id, { reminderDays: [3, 1] });
        const refreshed = await resolveChurchContext(context.actor, { id: church.id });

        const alice = await loginIn(church, "Alice", "alice@example.com");
        const bob = await loginIn(church, "Bob", "bob@example.com");
        const carol = await loginIn(church, "Carol", "carol@example.com");
        for (const p of [alice, bob, carol]) {
            await addMinistryPerson(refreshed, music.id, { personId: p.person.id });
        }

        // S1: 2028-11-04 09:00-10:30 America/Sao_Paulo (= 12:00-13:30 UTC).
        // 3-day reminder due at 2028-11-01T12:00:00Z; 1-day reminder due at 2028-11-03T12:00:00Z.
        // S2: 2028-11-11 09:00-10:30 America/Sao_Paulo (= 12:00-13:30 UTC).
        const s1 = await serviceFor(refreshed, [music.id, welcome.id], "2028-11-04", "Sabbath 1");
        const s2 = await serviceFor(refreshed, [music.id], "2028-11-11", "Sabbath 2");
        const key1 = { serviceId: s1.id, ministryId: music.id };
        const key1Welcome = { serviceId: s1.id, ministryId: welcome.id };
        const key2 = { serviceId: s2.id, ministryId: music.id };

        await addAssignment(refreshed, key1, { personId: alice.person.id, positionId: implicitPositionId(music.id) });
        await addAssignment(refreshed, key2, { personId: bob.person.id, positionId: implicitPositionId(music.id) });
        // Carol already serves on Welcome at S1 (to test SentReminder deduplication per Person/Service)
        await addAssignment(refreshed, key1Welcome, { personId: carol.person.id, positionId: implicitPositionId(welcome.id) });

        const pub1 = await publishSchedule(refreshed, key1);
        await publishSchedule(refreshed, key1Welcome);
        const pub2 = await publishSchedule(refreshed, key2);

        const aliceAssign1 = pub1.positions[0]!.assignments[0]!;
        const bobAssign2 = pub2.positions[0]!.assignments[0]!;

        // Initial publication notifications at 2028-10-15T12:11:00Z
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        const aliceOldResponseToken = to("alice@example.com")[0]!.text.match(/\/respond\/([\w.-]+)/)![1]!;
        sent.length = 0;

        // On 2028-10-20 (well before 3-day reminder), Alice and Bob complete a Swap (Alice -> S2, Bob -> S1)
        at("2028-10-20T12:00:00Z");
        const aliceCtx = await resolveChurchContext(alice.actor, { id: church.id });
        const bobCtx = await resolveChurchContext(bob.actor, { id: church.id });
        const carolCtx = await resolveChurchContext(carol.actor, { id: church.id });
        const swap = await createSwap(aliceCtx, {
            kind: "swap",
            requesterAssignmentId: aliceAssign1.id,
            requesterSchedulePublishedAt: pub1.publishedAt!.toISOString(),
            targetAssignmentId: bobAssign2.id,
            targetSchedulePublishedAt: pub2.publishedAt!.toISOString(),
            reason: null,
        });
        const acceptedSwap = await acceptSwap(bobCtx, swap.id);
        await dispatchAndDeliver();
        sent.length = 0;

        // Alice's old ResponseLink now resolves to "noLongerApplies"
        expect(await getResponseLink(null, aliceOldResponseToken)).toMatchObject({ state: "noLongerApplies" });

        // At 3-day reminder for S1 (2028-11-01T12:00:00Z):
        // - Bob (incoming on S1) gets the 3-day reminder
        // - Carol (on Welcome at S1) gets the 3-day reminder
        // - Alice (outgoing from S1) does NOT get any reminder!
        at("2028-11-01T12:00:00Z");
        await dispatchAndDeliver();
        expect(to("bob@example.com")).toHaveLength(1);
        expect(to("bob@example.com")[0]!.text).toContain("Sabbath 1");
        expect(to("carol@example.com")).toHaveLength(1);
        expect(to("alice@example.com")).toHaveLength(0);
        sent.length = 0;

        // SentReminder deduplication: 5 minutes later (still inside the 30-minute catch-up window),
        // re-running reminders sends nothing for Bob or Carol because SentReminder already recorded (personId, serviceId, key).
        at("2028-11-01T12:05:00Z");
        expect(await runDueReminders()).toBe(0);

        // 12-hour buffer:
        // At 2028-11-03T06:00:00Z (6 hours before the 1-day reminder for S1 at 12:00Z),
        // Bob hands over his S1 Music Assignment to Carol.
        // Because Carol accepted only 6h before the 1-day reminder (< 12h buffer), her new Music Assignment
        // does NOT trigger a reminder at 12:00Z (though her older Welcome Assignment still triggers 1 reminder for Welcome only).
        at("2028-11-03T06:00:00Z");
        const handoverToCarol = await createSwap(bobCtx, {
            kind: "handover",
            requesterAssignmentId: acceptedSwap.resultRecipientAssignmentId!,
            requesterSchedulePublishedAt: pub1.publishedAt!.toISOString(),
            recipientPersonId: carol.person.id,
            reason: null,
        });
        await acceptSwap(carolCtx, handoverToCarol.id);
        await dispatchAndDeliver();
        sent.length = 0;

        // At 2028-11-03T12:00:00Z (1-day reminder for S1):
        // - Bob (outgoing) gets nothing
        // - Carol gets ONLY Welcome (her Music Assignment was communicated 6h ago < 12h buffer)
        at("2028-11-03T12:00:00Z");
        await dispatchAndDeliver();
        expect(to("bob@example.com")).toHaveLength(0);
        expect(to("carol@example.com")).toHaveLength(1);
        expect(to("carol@example.com")[0]!.text).toContain("Welcome");
        expect(to("carol@example.com")[0]!.text).not.toContain("Music");
        sent.length = 0;

        // Future reschedule on S2 (now held by Alice, NOT Bob) reaches Alice with "changed" and never Bob
        at("2028-11-05T10:00:00Z");
        await updateService(refreshed, s2.id, { startTime: "10:00", endTime: "11:30" });
        at("2028-11-05T10:11:00Z");
        await dispatchAndDeliver();
        expect(to("alice@example.com")).toHaveLength(1);
        expect(to("alice@example.com")[0]!.subject).toContain("Schedule changed");
        expect(to("alice@example.com")[0]!.text).toContain("Sabbath 2");
        expect(to("bob@example.com")).toHaveLength(0);
        sent.length = 0;

        // Future cancellation of S2 reaches Alice at once and never Bob
        at("2028-11-06T10:00:00Z");
        await changeServiceStatus(refreshed, s2.id, "cancel");
        await dispatchAndDeliver();
        expect(to("alice@example.com")).toHaveLength(1);
        expect(to("alice@example.com")[0]!.text).toContain("Service cancelled");
        expect(to("alice@example.com")[0]!.text).toContain("Sabbath 2");
        expect(to("bob@example.com")).toHaveLength(0);
    });

    it("never marks the accepter notNotified (even when a minor's Guardian e-mail fails), and marks a Swap requester notNotified only on permanent SMTP failure until Resend clears it", async () => {
        const setup = await churchWithTwoMinistries({ requireConsent: false });
        const { church, context, music } = setup;
        const alice = await loginIn(church, "Alice", "alice@example.com");
        const bobMinor = await loginIn(church, "Bob Minor", "bob-minor@example.com");
        await db.link.update({
            where: { personId_churchId: { personId: bobMinor.person.id, churchId: church.id } },
            data: { guardianName: "Bob Parent", guardianEmail: "bob-parent@example.com" },
        });

        const s1 = await serviceFor(context, [music.id], "2028-11-04", "Sabbath 1");
        const s2 = await serviceFor(context, [music.id], "2028-11-11", "Sabbath 2");
        const key1 = { serviceId: s1.id, ministryId: music.id };
        const key2 = { serviceId: s2.id, ministryId: music.id };

        await addAssignment(context, key1, { personId: alice.person.id, positionId: implicitPositionId(music.id) });
        await addAssignment(context, key2, { personId: bobMinor.person.id, positionId: implicitPositionId(music.id) });
        const pub1 = await publishSchedule(context, key1);
        const pub2 = await publishSchedule(context, key2);
        const aliceAssign1 = pub1.positions[0]!.assignments[0]!;
        const bobAssign2 = pub2.positions[0]!.assignments[0]!;

        const done = new Set<string>();
        at("2028-10-15T12:11:00Z");
        await runDueNotifications();
        await deliverAllQueued(done);

        // Alice proposes Swap to Bob (minor)
        const aliceCtx = await resolveChurchContext(alice.actor, { id: church.id });
        const bobCtx = await resolveChurchContext(bobMinor.actor, { id: church.id });
        const swap = await createSwap(aliceCtx, {
            kind: "swap",
            requesterAssignmentId: aliceAssign1.id,
            requesterSchedulePublishedAt: pub1.publishedAt!.toISOString(),
            targetAssignmentId: bobAssign2.id,
            targetSchedulePublishedAt: pub2.publishedAt!.toISOString(),
            reason: null,
        });
        await deliverAllQueued(done);

        // Now turn SMTP failure ON before Bob (minor) accepts the Swap!
        // Both Alice's swapAccepted e-mail and Bob's Guardian copy e-mail will permanently fail.
        failing.on = true;
        const accepted = await acceptSwap(bobCtx, swap.id);

        // While deliveries are still pending: neither is flagged notNotified
        expect(await assignmentOf(context, key1, bobMinor.person.id)).toMatchObject({
            id: accepted.resultRecipientAssignmentId,
            notNotified: false,
        });
        expect(await assignmentOf(context, key2, alice.person.id)).toMatchObject({
            id: accepted.resultRequesterAssignmentId,
            notNotified: false,
        });

        // Exhaust all SMTP retries -> both e-mails fail permanently
        await deliverAllQueued(done);

        // Bob (minor accepter) is STILL NOT flagged notNotified (notificationId: null, acknowledged in-app)
        // even though his Guardian's copy e-mail permanently failed!
        expect(await assignmentOf(context, key1, bobMinor.person.id)).toMatchObject({
            id: accepted.resultRecipientAssignmentId,
            notNotified: false,
        });

        // Alice (Swap requester) IS flagged notNotified because her swapAccepted e-mail permanently failed
        expect(await assignmentOf(context, key2, alice.person.id)).toMatchObject({
            id: accepted.resultRequesterAssignmentId,
            notNotified: true,
            canResend: true,
        });

        // Standard leader Resend succeeds once SMTP recovers and clears notNotified on Alice's new Assignment
        failing.on = false;
        sent.length = 0;
        await resendAssignmentNotification(context, key2, accepted.resultRequesterAssignmentId!);
        await deliverAllQueued(done);

        expect(await assignmentOf(context, key2, alice.person.id)).toMatchObject({
            id: accepted.resultRequesterAssignmentId,
            notNotified: false,
        });
        expect(to("alice@example.com")).toHaveLength(1);
        expect(to("alice@example.com")[0]!.text).toContain("Sabbath 2");
    });
});
