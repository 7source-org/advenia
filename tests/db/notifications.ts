// Shared set-up of the Notifications service tests: a captured e-mail transport, a controlled clock, a Church with two
// Ministries and the worker's dispatch-then-deliver loop.
import { afterEach, beforeEach, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { createMinistry } from "@/features/ministries/service";
import { runDueReminders } from "@/features/notifications/reminders";
import { deliverNotification, runDueNotifications } from "@/features/notifications/service";
import { updatePreferences } from "@/features/preferences/service";
import { publishNotice } from "@/features/privacy/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { createService } from "@/features/services/service";
import { createSwap } from "@/features/swaps/service";
import { type SentEmail, setEmailTransport } from "@/lib/email";
import { administeredChurch, linkLogin, queuedJobs, regularLogin } from "./factories";

/** E-mails the provider accepted, in order; `failing.on` makes it refuse them. Call once per test file. */
export function captureEmails() {
    const sent: SentEmail[] = [];
    const failing = { on: false };
    beforeEach(() => {
        sent.length = 0;
        failing.on = false;
        setEmailTransport({
            async sendMail(mail) {
                if (failing.on) throw new Error("SMTP 554 mailbox unavailable");
                sent.push(mail);
                return { messageId: `<${sent.length}@test>` };
            },
        });
    });
    afterEach(() => {
        setEmailTransport(undefined);
        vi.useRealTimers();
    });
    return { sent, failing };
}

/** Moves the faked clock (`vi.useFakeTimers({ toFake: ["Date"] })`) to an ISO instant. */
export const at = (iso: string) => vi.setSystemTime(new Date(iso));

const delivered = new Set<string>();

/** Runs the dispatchers (Notifications, then reminders) and every delivery they queued not run yet, as the worker would. */
export async function dispatchAndDeliver() {
    await runDueNotifications();
    await runDueReminders();
    const results = [];
    for (const job of await queuedJobs("notification.deliver")) {
        if (delivered.has(job.deliveryId)) continue;
        delivered.add(job.deliveryId);
        results.push(await deliverNotification(job).catch(() => "retry"));
    }
    return results;
}

/** A Church (São Paulo, pt-BR) with the Music and Welcome Ministries, the clock frozen at 2028-10-15 12:00 UTC. */
export async function churchWithTwoMinistries({ requireConsent = false } = {}) {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2028-10-15T12:00:00Z");
    const { church, context } = await administeredChurch({ name: "Central Church" });
    await updateChurch(context.actor, church.id, {
        requireConsent,
        dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
    });
    if (requireConsent) await publishNotice(context, {});
    const refreshed = await resolveChurchContext(context.actor, { id: church.id });
    const music = await createMinistry(refreshed, { name: "Music", icon: "users", description: null });
    const welcome = await createMinistry(refreshed, { name: "Welcome", icon: "users", description: null });
    return { church, context: refreshed, music, welcome };
}

export type NotificationChurch = Awaited<ReturnType<typeof churchWithTwoMinistries>>;

/** A 09:00–10:30 Service on `localDate` planning each Ministry's implicit Position (or the given Positions). */
export async function serviceFor(
    context: NotificationChurch["context"],
    ministryIds: string[],
    localDate: string,
    name = `Worship ${localDate}`,
    positions?: Record<string, string[]>,
) {
    return createService(context, {
        name,
        localDate,
        startTime: "09:00",
        endTime: "10:30",
        endsNextDay: false,
        ministries: ministryIds.map((ministryId) => ({
            ministryId,
            positions: (positions?.[ministryId] ?? [implicitPositionId(ministryId)]).map((positionId) => ({ positionId })),
        })),
    });
}

/** A login linked to the Church, writing in English: its Person id (as `personWithoutLogin`'s `person`) and actor. */
export async function loginIn(church: { id: string }, name: string, email: string) {
    const { login, actor } = await regularLogin({ name, email });
    await linkLogin(login, church);
    await updatePreferences(actor, { locale: "en" });
    return { person: { id: login.personId }, actor };
}

/**
 * People assigned in each Ministry (default: Music) of a Service on 2028-11-04, published, and their Notifications
 * written, not delivered.
 */
export async function notifyAssigned(
    { context, music }: Pick<NotificationChurch, "context" | "music">,
    people: string[],
    ministries = [music.id],
) {
    const service = await serviceFor(context, ministries, "2028-11-04");
    for (const ministryId of ministries) await publishPeople(context, { serviceId: service.id, ministryId }, people);
    at("2028-10-15T12:11:00Z");
    await runDueNotifications();
    return service;
}

/** Publishes the Schedule of a Ministry for a Service with these people in its implicit Position. */
export async function publishPeople(
    context: NotificationChurch["context"],
    key: { serviceId: string; ministryId: string },
    people: string[],
) {
    for (const personId of people) await addAssignment(context, key, { personId, positionId: implicitPositionId(key.ministryId) });
    return publishSchedule(context, key);
}

/** A Person assigned in three Ministries (Choir, Music and Welcome) of that Service, as `notifyAssigned`. */
export async function notifyAssignedInThree(state: Pick<NotificationChurch, "context" | "music" | "welcome">, personId: string) {
    const choir = await createMinistry(state.context, { name: "Choir", icon: "users", description: null });
    return notifyAssigned(state, [personId], [choir.id, state.music.id, state.welcome.id]);
}

type Member = Awaited<ReturnType<typeof loginIn>>;

/** Alice and Bob, each published alone in Music on a day of their own; `propose` asks Bob for a Swap or a Handover. */
export async function readyToSwap({ church, context, music }: NotificationChurch, alice: Member, bob: Member) {
    const published = async ({ person }: Member, date: string) => {
        const service = await serviceFor(context, [music.id], date);
        const schedule = await publishPeople(context, { serviceId: service.id, ministryId: music.id }, [person.id]);
        return { id: schedule.positions[0]!.assignments[0]!.id, publishedAt: schedule.publishedAt!.toISOString() };
    };
    const hers = await published(alice, "2028-11-04");
    const his = await published(bob, "2028-11-11");
    const requester = { requesterAssignmentId: hers.id, requesterSchedulePublishedAt: hers.publishedAt, reason: null };
    return async (kind: "swap" | "handover") =>
        createSwap(
            await resolveChurchContext(alice.actor, { id: church.id }),
            kind === "swap"
                ? { kind, ...requester, targetAssignmentId: his.id, targetSchedulePublishedAt: his.publishedAt }
                : { kind, ...requester, recipientPersonId: bob.person.id },
        );
}
