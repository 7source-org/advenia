import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { createMinistry } from "@/features/ministries/service";
import { updatePreferences } from "@/features/preferences/service";
import { publishNotice } from "@/features/privacy/service";
import { addAssignment, publishMonthSchedules, previewMonthlyPublication, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { createService } from "@/features/services/service";
import { type SentEmail, setEmailTransport } from "@/lib/email";
import { administeredChurch, deactivateChurchRow, linkLogin, personWithoutLogin, queuedJobs, regularLogin } from "@/test/db/factories";
import { myNotificationsQuery } from "./schemas";
import {
    countUnreadNotifications,
    deliverNotification,
    expireNotifications,
    listMyNotifications,
    markAllNotificationsRead,
    markNotificationRead,
    runDueNotifications,
} from "./service";

const sent: SentEmail[] = [];
let failing = false;

beforeEach(() => {
    sent.length = 0;
    failing = false;
    setEmailTransport({
        async sendMail(mail) {
            if (failing) throw new Error("SMTP 554 mailbox unavailable");
            sent.push(mail);
            return { messageId: `<${sent.length}@test>` };
        },
    });
});
afterEach(() => {
    setEmailTransport(undefined);
    vi.useRealTimers();
});

const at = (iso: string) => vi.setSystemTime(new Date(iso));

/** Runs the dispatcher and every delivery it queued, as the worker would. */
async function dispatchAndDeliver() {
    await runDueNotifications();
    const results = [];
    for (const job of await queuedJobs("notification.deliver")) results.push(await deliverNotification(job).catch(() => "retry"));
    return results;
}

async function churchWithTwoMinistries({ requireConsent = false } = {}) {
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

async function serviceFor(
    context: Awaited<ReturnType<typeof churchWithTwoMinistries>>["context"],
    ministryIds: string[],
    localDate: string,
    name = `Worship ${localDate}`,
) {
    return createService(context, {
        name,
        localDate,
        startTime: "09:00",
        endTime: "10:30",
        endsNextDay: false,
        ministries: ministryIds.map((ministryId) => ({ ministryId, positions: [{ positionId: implicitPositionId(ministryId) }] })),
    });
}

describe("Notifying a published Schedule", () => {
    it("sends one e-mail per Person after the quiet window, listing every Assignment the publications gave them", async () => {
        const { context, music, welcome } = await churchWithTwoMinistries();
        const maria = await personWithoutLogin(context.church, { name: "Maria", email: "maria@example.com" });
        const saturdays = ["2028-11-04", "2028-11-11"];
        const services = [];
        for (const localDate of saturdays) {
            const service = await serviceFor(context, [music.id, welcome.id], localDate);
            for (const ministryId of [music.id, welcome.id]) {
                await addAssignment(
                    context,
                    { serviceId: service.id, ministryId },
                    { personId: maria.person.id, positionId: implicitPositionId(ministryId) },
                );
            }
            services.push(service);
        }

        const preview = await previewMonthlyPublication(context, { month: "2028-11", ministryId: music.id });
        await publishMonthSchedules(context, {
            month: "2028-11",
            ministryId: music.id,
            selection: preview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
        });
        at("2028-10-15T12:04:00Z");
        for (const service of services) await publishSchedule(context, { serviceId: service.id, ministryId: welcome.id });

        // The window restarted with the second publication: nothing at 12:12, one e-mail at 12:14.
        at("2028-10-15T12:12:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        expect(sent).toHaveLength(0);

        at("2028-10-15T12:14:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent).toHaveLength(1);
        const [email] = sent;
        expect(email!.to).toBe("maria@example.com");
        // The Church's default language (pt-BR) and its time zone (São Paulo: 09:00 local)
        expect(email!.subject).toContain("Central Church");
        expect(email!.text).toContain("Music");
        expect(email!.text).toContain("Welcome");
        expect(email!.text).toMatch(/4 de novembro/);
        expect(email!.text).toMatch(/11 de novembro/);
        expect(email!.text).toContain("09:00");

        // Running again sends nothing more
        at("2028-10-15T13:00:00Z");
        await runDueNotifications();
        expect(await queuedJobs("notification.deliver")).toHaveLength(1);
    });

    it("writes in the Person's own language, then the login's, else the Church's default", async () => {
        const { church, context, music } = await churchWithTwoMinistries();
        const ana = await personWithoutLogin(church, { name: "Ana", email: "ana@example.com" });
        const { db } = await import("@/lib/db");
        await db.person.update({ where: { id: ana.person.id }, data: { language: "en" } });
        const lucas = await regularLogin({ name: "Lucas", email: "lucas@example.com" });
        await linkLogin(lucas.login, church);
        await updatePreferences(lucas.actor, { locale: "es-419" });

        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        const positionId = implicitPositionId(music.id);
        await addAssignment(context, key, { personId: ana.person.id, positionId });
        await addAssignment(context, key, { personId: lucas.login.personId, positionId });
        await publishSchedule(context, key);

        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        const byRecipient = new Map(sent.map((email) => [email.to, email]));
        expect(byRecipient.get("ana@example.com")!.text).toMatch(/Saturday, November 4/);
        expect(byRecipient.get("lucas@example.com")!.text).toMatch(/sábado, 4 de noviembre/i);
    });

    it("skips a Person without an e-mail address and a Person awaiting Consent", async () => {
        const { church, context, music } = await churchWithTwoMinistries({ requireConsent: true });
        const noEmail = await personWithoutLogin(church, { name: "No Email", email: null, phone: "+5511999990000" });
        const awaiting = await personWithoutLogin(church, { name: "Awaiting", email: "awaiting@example.com" });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        const positionId = implicitPositionId(music.id);
        await addAssignment(context, key, { personId: noEmail.person.id, positionId });
        await addAssignment(context, key, { personId: awaiting.person.id, positionId });
        await publishSchedule(context, key);

        at("2028-10-15T12:11:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        expect(sent.filter(({ subject }) => !/consent|consentimento/i.test(subject))).toHaveLength(0);
    });

    it("drafts and a refused publication notify nobody", async () => {
        const { church, context, music } = await churchWithTwoMinistries();
        const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: maria.person.id, positionId: implicitPositionId(music.id) });
        await expect(publishSchedule(context, key, new Date("2000-01-01T00:00:00Z"))).rejects.toMatchObject({ status: 412 });

        at("2028-10-15T13:00:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
    });

    it("records a delivery as failed with the provider's error after its last attempt", async () => {
        const { church, context, music } = await churchWithTwoMinistries();
        const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: maria.person.id, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        await runDueNotifications();
        const [job] = await queuedJobs("notification.deliver");

        failing = true;
        const outcomes: string[] = [];
        for (let attempt = 0; attempt < 7; attempt += 1) {
            outcomes.push(await deliverNotification(job!).catch((error: Error) => `retry: ${error.message}`));
        }
        expect(outcomes.slice(0, 6).every((outcome) => outcome.startsWith("retry"))).toBe(true);
        expect(outcomes[6]).toBe("failed");
        // A later retry of the same job is a no-op
        failing = false;
        expect(await deliverNotification(job!)).toBe("skipped");
        expect(sent).toHaveLength(0);
    });
});

describe("Lost deliveries", () => {
    it("records as failed a delivery whose job was lost before its last attempt", async () => {
        const { church, context, music } = await churchWithTwoMinistries();
        const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: maria.person.id, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        await runDueNotifications();
        const [job] = await queuedJobs("notification.deliver");
        failing = true;
        await expect(deliverNotification(job!)).rejects.toThrow("will be retried");

        // Its retries never ran: an hour later it is still pending, two hours later it failed
        at("2028-10-15T13:12:00Z");
        await runDueNotifications();
        failing = false;
        at("2028-10-15T13:12:30Z");
        const { db } = await import("@/lib/db");
        expect(await db.notificationDelivery.findFirst({ select: { status: true } })).toEqual({ status: "pending" });
        at("2028-10-15T14:13:00Z");
        await runDueNotifications();
        expect(await db.notificationDelivery.findFirst({ select: { status: true, error: true } })).toEqual({
            status: "failed",
            error: "The delivery did not complete",
        });
        expect(await deliverNotification(job!)).toBe("skipped");
        expect(sent).toHaveLength(0);
    });
});

describe("In-app Notifications", () => {
    async function publishedIn(
        context: Awaited<ReturnType<typeof churchWithTwoMinistries>>["context"],
        ministryId: string,
        personId: string,
    ) {
        const service = await serviceFor(context, [ministryId], "2028-11-04");
        const key = { serviceId: service.id, ministryId };
        await addAssignment(context, key, { personId, positionId: implicitPositionId(ministryId) });
        await publishSchedule(context, key);
    }

    it("lists a login's Notifications across Churches, newest first, and marks them as read", async () => {
        const first = await churchWithTwoMinistries();
        const second = await churchWithTwoMinistries();
        const lucas = await regularLogin({ name: "Lucas", email: "lucas@example.com" });
        await linkLogin(lucas.login, first.church);
        await linkLogin(lucas.login, second.church);
        const other = await regularLogin({ name: "Other", email: "other@example.com" });

        await publishedIn(first.context, first.music.id, lucas.login.personId);
        at("2028-10-15T12:11:00Z");
        await runDueNotifications();
        await publishedIn(second.context, second.welcome.id, lucas.login.personId);
        at("2028-10-15T12:22:00Z");
        await runDueNotifications();

        const page = await listMyNotifications(lucas.actor, myNotificationsQuery.parse({}));
        expect(page.pagination.total).toBe(2);
        expect(page.data.map(({ church }) => church.slug)).toEqual([second.church.slug, first.church.slug]);
        expect(page.data[0]).toMatchObject({
            kind: "assignments",
            readAt: null,
            church: { id: second.church.id, name: second.church.name },
            assignments: [{ ministry: "Welcome", position: null, service: "Worship 2028-11-04", timeZone: "America/Sao_Paulo" }],
        });
        expect(await countUnreadNotifications(lucas.actor)).toEqual({ unread: 2 });
        expect(await listMyNotifications(other.actor, myNotificationsQuery.parse({}))).toMatchObject({
            data: [],
            pagination: { total: 0 },
        });

        await expect(markNotificationRead(other.actor, page.data[0]!.id)).rejects.toMatchObject({
            status: 404,
            code: "NOTIFICATION_NOT_FOUND",
        });
        const read = await markNotificationRead(lucas.actor, page.data[0]!.id);
        expect(read.readAt).not.toBeNull();
        expect(await countUnreadNotifications(lucas.actor)).toEqual({ unread: 1 });
        expect((await listMyNotifications(lucas.actor, myNotificationsQuery.parse({ unread: "true" }))).data).toHaveLength(1);
        expect(await markAllNotificationsRead(lucas.actor)).toEqual({ updated: 1 });
        expect(await countUnreadNotifications(lucas.actor)).toEqual({ unread: 0 });
    });

    it("keeps no in-app copy for a Person without a login, and hides a deactivated Church's", async () => {
        const { church, context, music } = await churchWithTwoMinistries();
        const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const lucas = await regularLogin({ name: "Lucas", email: "lucas@example.com" });
        await linkLogin(lucas.login, church);
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        for (const personId of [maria.person.id, lucas.login.personId]) {
            await addAssignment(context, key, { personId, positionId: implicitPositionId(music.id) });
        }
        await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        expect(await runDueNotifications()).toBe(2);
        expect(await countUnreadNotifications(lucas.actor)).toEqual({ unread: 1 });

        await deactivateChurchRow(church);
        expect(await countUnreadNotifications(lucas.actor)).toEqual({ unread: 0 });
        expect((await listMyNotifications(lucas.actor, myNotificationsQuery.parse({}))).data).toEqual([]);
    });

    it("deletes Notifications 90 days after they were created, read or not", async () => {
        const { church, context, music } = await churchWithTwoMinistries();
        const lucas = await regularLogin({ name: "Lucas", email: "lucas@example.com" });
        await linkLogin(lucas.login, church);
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: lucas.login.personId, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        await runDueNotifications();

        at("2029-01-13T12:10:00Z");
        expect(await expireNotifications()).toBe(0);
        at("2029-01-13T12:12:00Z");
        expect(await expireNotifications()).toBe(1);
        expect(await countUnreadNotifications(lucas.actor)).toEqual({ unread: 0 });
    });
});
