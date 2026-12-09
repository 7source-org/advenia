import { describe, expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { nameMinistryLeader } from "@/features/ministries/service";
import { updatePerson } from "@/features/persons/service";
import { publishNotice, requestConsent } from "@/features/privacy/service";
import { addAssignment, getSchedule, publishSchedule, resendAssignmentNotification } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { instanceAdministrator, personWithoutLogin, queuedJobs } from "@test/db/factories";
import {
    type NotificationChurch,
    at,
    captureEmails,
    churchWithTwoMinistries,
    dispatchAndDeliver,
    loginIn,
    serviceFor,
} from "@test/db/notifications";
import { MAX_DELIVERY_ATTEMPTS, deliveryLogQuery } from "./schemas";
import { deliverNotification, expireNotifications, listDeliveryLog, resendDeliveryLogEntry } from "./service";

const { sent, failing } = captureEmails();

const log = (context: NotificationChurch["context"], query: Record<string, string> = {}) =>
    listDeliveryLog(context, deliveryLogQuery.parse(query));

/** Runs every queued delivery not run yet until it either goes out or fails for good (the queue's retries). */
async function deliverAll(done: Set<string>) {
    await dispatchAndDeliver();
    for (const job of await queuedJobs("notification.deliver")) {
        if (done.has(job.deliveryId)) continue;
        done.add(job.deliveryId);
        for (let attempt = 0; attempt < MAX_DELIVERY_ATTEMPTS; attempt += 1) {
            const outcome = await deliverNotification(job).catch(() => "retry");
            if (outcome !== "retry") break;
        }
    }
}

/**
 * One Service with Music and Welcome: Maria (e-mail) on both, Bia (no e-mail) on Music, Lucas (a login) on Welcome.
 * Lia leads Music. Published at 12:00 and dispatched at 12:11.
 */
async function publishedService(setup: NotificationChurch) {
    const { church, context, music, welcome } = setup;
    const lia = await loginIn(church, "Lia Leader", "lia@example.com");
    await nameMinistryLeader(context, music.id, { personId: lia.person.id });
    const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
    const bia = await personWithoutLogin(church, { name: "Bia", email: null });
    const lucas = await loginIn(church, "Lucas", "lucas@example.com");
    const service = await serviceFor(context, [music.id, welcome.id], "2028-11-04");
    const musicKey = { serviceId: service.id, ministryId: music.id };
    const welcomeKey = { serviceId: service.id, ministryId: welcome.id };
    for (const personId of [maria.person.id, bia.person.id])
        await addAssignment(context, musicKey, { personId, positionId: implicitPositionId(music.id) });
    for (const personId of [maria.person.id, lucas.person.id])
        await addAssignment(context, welcomeKey, { personId, positionId: implicitPositionId(welcome.id) });
    await publishSchedule(context, musicKey);
    await publishSchedule(context, welcomeKey);
    const leader = await resolveChurchContext(lia.actor, { id: church.id });
    return { lia, leader, maria, bia, lucas, musicKey, welcomeKey };
}

const assignmentOf = async (context: NotificationChurch["context"], key: { serviceId: string; ministryId: string }, personId: string) =>
    (await getSchedule(context, key)).positions
        .flatMap(({ assignments }) => assignments)
        .find(({ person }) => person?.personId === personId)!;

describe("Delivery log", () => {
    it("lists every delivery of the Church to its administrators: time, recipient, kind, channel, status and error", async () => {
        const setup = await churchWithTwoMinistries();
        const { maria, lucas } = await publishedService(setup);
        at("2028-10-15T12:11:00Z");
        failing.on = true;
        await deliverAll(new Set());

        const { data, pagination } = await log(setup.context);
        expect(pagination.total).toBe(3);
        const rows = data.map(({ recipient, kind, channel, status, error, ministries }) => ({
            name: recipient.name,
            address: recipient.address,
            kind,
            channel,
            status,
            error,
            ministries: ministries.map(({ name }) => name).sort(),
        }));
        expect(rows).toEqual(
            expect.arrayContaining([
                {
                    name: "Maria",
                    address: "maria@example.com",
                    kind: "assignments",
                    channel: "email",
                    status: "failed",
                    error: "SMTP 554 mailbox unavailable",
                    ministries: ["Music", "Welcome"],
                },
                {
                    name: "Lucas",
                    address: "lucas@example.com",
                    kind: "assignments",
                    channel: "email",
                    status: "failed",
                    error: "SMTP 554 mailbox unavailable",
                    ministries: ["Welcome"],
                },
                {
                    name: "Lucas",
                    address: null,
                    kind: "assignments",
                    channel: "inApp",
                    status: "sent",
                    error: null,
                    ministries: ["Welcome"],
                },
            ]),
        );
        // Bia has no e-mail and no login: her Notification reached no channel, so it has no entry
        expect(data.some(({ recipient }) => recipient.personId === maria.person.id)).toBe(true);
        expect(data.every(({ recipient }) => [maria.person.id, lucas.person.id].includes(recipient.personId!))).toBe(true);
        expect(
            data
                .find(({ recipient }) => recipient.name === "Maria")!
                .assignments.map(({ ministry }) => ministry)
                .sort(),
        ).toEqual(["Music", "Welcome"]);

        // Filters: status, Ministry and period
        expect((await log(setup.context, { status: "sent" })).data.map(({ channel }) => channel)).toEqual(["inApp"]);
        expect((await log(setup.context, { ministryId: setup.music.id })).pagination.total).toBe(1);
        expect((await log(setup.context, { from: "2028-10-16T00:00:00Z" })).pagination.total).toBe(0);
        expect((await log(setup.context, { to: "2028-10-16T00:00:00Z" })).pagination.total).toBe(3);
        expect((await log(setup.context, { from: "2028-10-15T00:00:00Z", to: "2028-10-15T12:00:00Z" })).pagination.total).toBe(0);
        expect((await log(setup.context, { from: "2028-10-15T12:00:00Z", to: "2028-10-15T13:00:00Z" })).pagination.total).toBe(3);
    });

    it("shows a Ministry leader only the entries involving their Ministry, other Ministries' Assignments hidden", async () => {
        const setup = await churchWithTwoMinistries();
        const { leader, maria } = await publishedService(setup);
        // A Consent request is in the administrators' log, never a leader's
        await publishNotice(setup.context, {});
        await requestConsent(setup.context, maria.person.id);
        at("2028-10-15T12:11:00Z");
        await deliverAll(new Set());

        const all = await log(setup.context);
        expect(all.data.map(({ kind }) => kind)).toContain("consentRequest");

        const { data, pagination } = await log(leader);
        expect(pagination.total).toBe(1);
        const [entry] = data;
        expect(entry).toMatchObject({ kind: "assignments", channel: "email", status: "sent", recipient: { name: "Maria", address: null } });
        // Maria's message also listed her Welcome Assignment: hidden from Music's leader
        expect(entry!.assignments.map(({ ministry }) => ministry)).toEqual(["Music"]);
        expect(entry!.ministries.map(({ name }) => name)).toEqual(["Music"]);
        expect((await log(leader, { ministryId: setup.welcome.id })).pagination.total).toBe(0);
    });

    it("lets the Instance administrator read a Church's log without resending, and refuses people who lead nothing", async () => {
        const setup = await churchWithTwoMinistries();
        const { lucas } = await publishedService(setup);
        at("2028-10-15T12:11:00Z");
        await deliverAll(new Set());

        const { actor } = await instanceAdministrator();
        const instance = await resolveChurchContext(actor, { id: setup.church.id });
        const { data } = await log(instance);
        expect(data.length).toBe(3);
        expect(data.every(({ canResend }) => !canResend)).toBe(true);
        await expect(resendDeliveryLogEntry(instance, data[0]!.id)).rejects.toMatchObject({ status: 403 });

        const member = await resolveChurchContext(lucas.actor, { id: setup.church.id });
        await expect(log(member)).rejects.toMatchObject({ status: 403 });
    });

    it("hides entries 90 days after their Notification, before maintenance deletes them", async () => {
        const setup = await churchWithTwoMinistries();
        await publishedService(setup);
        at("2028-10-15T12:11:00Z");
        await deliverAll(new Set());
        at("2029-01-13T12:10:59Z");
        expect((await log(setup.context)).pagination.total).toBe(3);
        at("2029-01-13T12:12:00Z");
        expect((await log(setup.context)).pagination.total).toBe(0);
        await expireNotifications();
        expect((await log(setup.context)).pagination.total).toBe(0);
    });
});

describe("Not notified and resend", () => {
    it("marks an Assignment whose latest Notification reached no channel, and clears it once a resend goes out", async () => {
        const setup = await churchWithTwoMinistries();
        const { leader, maria, bia, musicKey, welcomeKey } = await publishedService(setup);
        const done = new Set<string>();
        at("2028-10-15T12:11:00Z");
        await deliverAll(done);

        // Bia has no e-mail: not notified, to her Ministry's leader and the administrators
        expect(await assignmentOf(leader, musicKey, bia.person.id)).toMatchObject({ notNotified: true, canResend: true });
        expect(await assignmentOf(setup.context, musicKey, bia.person.id)).toMatchObject({ notNotified: true });
        expect(await assignmentOf(leader, musicKey, maria.person.id)).toMatchObject({ notNotified: false });
        // Others don't see the marker
        const member = await resolveChurchContext((await loginIn(setup.church, "Rui", "rui@example.com")).actor, { id: setup.church.id });
        expect(await assignmentOf(member, musicKey, bia.person.id)).toMatchObject({ notNotified: false, canResend: false });

        // Correcting the contact sends nothing by itself
        const queued = (await queuedJobs("notification.deliver")).length;
        await updatePerson(setup.context, bia.person.id, { email: "bia@example.com" });
        await dispatchAndDeliver();
        expect(await queuedJobs("notification.deliver")).toHaveLength(queued);
        expect(await assignmentOf(leader, musicKey, bia.person.id)).toMatchObject({ notNotified: true });

        // The resend goes out at once with the Assignment as it stands
        const assignment = await assignmentOf(leader, musicKey, bia.person.id);
        sent.length = 0;
        const schedule = await resendAssignmentNotification(leader, musicKey, assignment.id);
        expect(schedule.positions[0]!.assignments.find(({ id }) => id === assignment.id)).toMatchObject({ notNotified: false });
        await deliverAll(done);
        expect(sent.map(({ to }) => to)).toEqual(["bia@example.com"]);
        expect(sent[0]!.text).toContain("Music");
        expect(await assignmentOf(leader, musicKey, bia.person.id)).toMatchObject({ notNotified: false });

        // Music's leader cannot resend a Welcome Assignment
        const welcome = await assignmentOf(setup.context, welcomeKey, maria.person.id);
        await expect(resendAssignmentNotification(leader, welcomeKey, welcome.id)).rejects.toMatchObject({ status: 403 });
    });

    it("marks an Assignment whose e-mail failed for good, and resends from the log entry", async () => {
        const setup = await churchWithTwoMinistries();
        const { leader, maria, musicKey } = await publishedService(setup);
        const done = new Set<string>();
        at("2028-10-15T12:11:00Z");
        failing.on = true;
        await deliverAll(done);
        failing.on = false;
        expect(await assignmentOf(leader, musicKey, maria.person.id)).toMatchObject({ notNotified: true });

        const [entry] = (await log(leader, { status: "failed" })).data;
        expect(entry).toMatchObject({ recipient: { name: "Maria" }, canResend: true });
        sent.length = 0;
        expect(await resendDeliveryLogEntry(leader, entry!.id)).toEqual({ resent: 1 });
        await deliverAll(done);
        // Only what the leader may see: Maria's Music Assignment, not her Welcome one
        expect(sent.map(({ to }) => to)).toEqual(["maria@example.com"]);
        expect(sent[0]!.text).toContain("Music");
        expect(sent[0]!.text).not.toContain("Welcome");
        expect(await assignmentOf(leader, musicKey, maria.person.id)).toMatchObject({ notNotified: false });

        // An administrator resends the whole entry
        sent.length = 0;
        expect(await resendDeliveryLogEntry(setup.context, entry!.id)).toEqual({ resent: 2 });
        await deliverAll(done);
        expect(sent[0]!.text).toContain("Welcome");
    });

    it("refuses a resend when nothing in it still applies, and an entry that isn't about the recipient's Assignments", async () => {
        const setup = await churchWithTwoMinistries();
        const { maria } = await publishedService(setup);
        await publishNotice(setup.context, {});
        await requestConsent(setup.context, maria.person.id);
        at("2028-10-15T12:11:00Z");
        await deliverAll(new Set());
        const entries = (await log(setup.context)).data;
        const consent = entries.find(({ kind }) => kind === "consentRequest")!;
        expect(consent.canResend).toBe(false);
        await expect(resendDeliveryLogEntry(setup.context, consent.id)).rejects.toMatchObject({ status: 409, code: "NOT_RESENDABLE" });

        // The Service ended: nothing applies any more
        const assignments = entries.find(({ kind, channel }) => kind === "assignments" && channel === "email")!;
        at("2028-11-05T12:00:00Z");
        await expect(resendDeliveryLogEntry(setup.context, assignments.id)).rejects.toMatchObject({
            status: 409,
            code: "NOTHING_TO_RESEND",
        });
        await expect(resendDeliveryLogEntry(setup.context, "00000000-0000-7000-8000-000000000000")).rejects.toMatchObject({
            status: 404,
        });
    });
});
