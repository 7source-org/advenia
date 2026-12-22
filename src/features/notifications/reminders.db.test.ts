import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { updateMinistry } from "@/features/ministries/service";
import { addAssignment, publishSchedule, removeAssignment, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService, updateService } from "@/features/services/service";
import { updatePerson } from "@/features/persons/service";
import { getPreferences, updatePreferences } from "@/features/preferences/service";
import { confirmStopReminders, getStopReminders } from "@/features/stop-reminders/service";
import { apiKeyActorFor, linkLogin, personWithoutLogin } from "@test/db/factories";
import {
    type NotificationChurch,
    at,
    captureEmails,
    churchWithTwoMinistries,
    dispatchAndDeliver,
    loginIn,
    notifyAssigned,
    publishPeople,
} from "@test/db/notifications";
import { listMyNotifications, upcomingReminders } from "./service";
import { myNotificationsQuery } from "./schemas";
import { stopRemindersToken } from "./stop-token";

const { sent } = captureEmails();

/** The e-mails sent so far, their text with the narrow spaces of formatted hours made plain; then forgets them. */
function take() {
    const taken = sent.map((email) => ({ ...email, text: email.text.replace(/[\u2009\u202f]/g, " ") }));
    sent.length = 0;
    return taken;
}

/**
 * Maria (no login, English) and João (a login, English) on the Music Schedule of a Service on `localDate` at
 * `startTime` (Church's time zone: São Paulo unless set), published at `publishAt` and told 11 minutes later.
 */
async function publishedService({
    setup,
    localDate = "2028-11-04",
    startTime = "09:00",
    endTime = "10:30",
    publishAt = "2028-10-15T12:00:00Z",
}: {
    setup?: NotificationChurch;
    localDate?: string;
    startTime?: string;
    endTime?: string;
    publishAt?: string;
} = {}) {
    const { church, context, music, welcome } = setup ?? (await churchWithTwoMinistries());
    at(publishAt);
    const service = await createService(context, {
        name: "Sabbath worship",
        localDate,
        startTime,
        endTime,
        endsNextDay: false,
        ministries: [music.id, welcome.id].map((ministryId) => ({
            ministryId,
            positions: [{ positionId: implicitPositionId(ministryId) }],
        })),
    });
    const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com", language: "en" });
    const joao = await loginIn(church, "João", "joao@example.com");
    const key = { serviceId: service.id, ministryId: music.id };
    const positionId = implicitPositionId(music.id);
    await addAssignment(context, key, { personId: maria.person.id, positionId });
    await addAssignment(context, key, { personId: joao.person.id, positionId });
    const published = await publishSchedule(context, key);
    const assignmentOf = (personId: string) =>
        published.positions.flatMap(({ assignments }) => assignments).find(({ person }) => person?.personId === personId)!.id;
    at(new Date(new Date(publishAt).getTime() + 11 * 60_000).toISOString());
    await dispatchAndDeliver();
    const told = take();
    return {
        told,
        church,
        context,
        music,
        welcome,
        service,
        key,
        maria,
        joao,
        assignments: { maria: assignmentOf(maria.person.id), joao: assignmentOf(joao.person.id) },
    };
}

/** Moves the clock and runs the worker, returning the e-mails sent then. */
async function runAt(iso: string) {
    at(iso);
    await dispatchAndDeliver();
    return take();
}

describe("Reminders before a Service", () => {
    it("reminds each Person 7 days and 1 day before, at the Service's local clock time, once each", async () => {
        // Saturday 2028-11-04 09:00 in São Paulo is 12:00 UTC
        await publishedService();

        expect(await runAt("2028-10-28T11:59:00Z")).toEqual([]);
        const sevenDays = await runAt("2028-10-28T12:00:00Z");
        expect(sevenDays.map(({ to }) => to).toSorted()).toEqual(["joao@example.com", "maria@example.com"]);
        const maria = sevenDays.find(({ to }) => to === "maria@example.com")!;
        expect(maria.subject).toBe("Central Church: you serve in 7 days");
        expect(maria.text).toContain("Saturday, November 4 · 9:00 – 10:30 AM");
        // A Pending Assignment asks for confirmation, with its Response link and a way to stop reminders
        expect(maria.text).toContain("Awaiting your confirmation");
        expect(maria.text).toMatch(/\/respond\/[\w-]+\.[\w-]+/);
        expect(maria.text).toMatch(/\/stop-reminders\/[\w-]+\.[\w-]+/);
        expect(maria.headers?.["List-Unsubscribe"]).toMatch(/^<http.+\/api\/v1\/stop-reminders\/[\w-]+\.[\w-]+\/stop>$/);
        expect(maria.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");

        // Never sent again
        expect(await runAt("2028-10-28T12:05:00Z")).toEqual([]);
        expect(await runAt("2028-11-03T11:59:00Z")).toEqual([]);
        const oneDay = await runAt("2028-11-03T12:00:00Z");
        expect(oneDay.map(({ subject }) => subject)).toEqual(["Central Church: you serve tomorrow", "Central Church: you serve tomorrow"]);
        expect(await runAt("2028-11-03T12:01:00Z")).toEqual([]);
    });

    it("shows the reminder in the app of a Person with a login", async () => {
        const { joao } = await publishedService();
        await runAt("2028-10-28T12:00:00Z");
        const { data } = await listMyNotifications(joao.actor, myNotificationsQuery.parse({}));
        expect(data[0]).toMatchObject({ kind: "reminder", days: 7, assignments: [{ ministry: "Music", status: "pending" }] });
    });

    it("lists a confirmed Assignment without asking again, and every Assignment of the Person in that Service", async () => {
        const { context, church, service, welcome, joao, key, assignments } = await publishedService();
        const own = await resolveChurchContext(joao.actor, { id: church.id });
        await respondToAssignment(own, key, assignments.joao, { response: "confirm" });
        const welcomeKey = { serviceId: service.id, ministryId: welcome.id };
        await addAssignment(context, welcomeKey, { personId: joao.person.id, positionId: implicitPositionId(welcome.id) });
        await publishSchedule(context, welcomeKey);
        await runAt("2028-10-15T13:00:00Z");

        const [reminder] = (await runAt("2028-10-28T12:00:00Z")).filter(({ to }) => to === "joao@example.com");
        expect(reminder!.text).toContain("Music");
        expect(reminder!.text).toContain("Welcome");
        expect(reminder!.text).toContain("Confirmed");
        expect(reminder!.text).toContain("Awaiting your confirmation");
        expect(reminder!.text.match(/\/respond\//g)).toHaveLength(1);
    });

    it("skips the 7-day reminder of a Person published 3 days before", async () => {
        await publishedService({ publishAt: "2028-11-01T12:00:00Z" });
        expect(await runAt("2028-10-28T12:00:00Z")).toEqual([]);
        expect((await runAt("2028-11-03T12:00:00Z")).map(({ subject }) => subject)).toEqual([
            "Central Church: you serve tomorrow",
            "Central Church: you serve tomorrow",
        ]);
    });

    it("skips the 1-day reminder of a Person published 30 hours before: it would follow their Notification within 12 hours", async () => {
        await publishedService({ publishAt: "2028-11-03T06:00:00Z" });
        expect(await runAt("2028-11-03T12:00:00Z")).toEqual([]);
        expect(await runAt("2028-11-04T11:00:00Z")).toEqual([]);
    });

    it("keeps the Service's local clock time across a DST change", async () => {
        const setup = await churchWithTwoMinistries();
        await updateChurch(setup.context.actor, setup.church.id, { timeZone: "America/New_York" });
        const context = await resolveChurchContext(setup.context.actor, { id: setup.church.id });
        // 19:00 on Wednesday 2028-11-08 is 00:00 UTC on the 9th (EST); New York leaves DST on 2028-11-05, so 19:00 a
        // week earlier is 23:00 UTC (EDT)
        const { joao } = await publishedService({
            setup: { ...setup, context },
            localDate: "2028-11-08",
            startTime: "19:00",
            endTime: "20:30",
        });
        await updatePreferences(joao.actor, { timeZone: "Asia/Tokyo" });
        at("2028-10-31T12:00:00Z");
        expect((await upcomingReminders(joao.actor)).reminders).toMatchObject([{ dueAt: "2028-11-01T23:00:00.000Z", days: 7 }]);
        expect(await runAt("2028-11-01T22:59:00Z")).toEqual([]);
        const [reminder] = await runAt("2028-11-01T23:00:00Z");
        expect(reminder!.subject).toBe("Central Church: you serve in 7 days");
        expect(reminder!.text).toContain("Wednesday, November 8 · 7:00 – 8:30 PM");
    });

    it("follows a rescheduled Service and the Church's current reminder days", async () => {
        const { context, church, service } = await publishedService();
        // Moved two days later: told at 13:10, then reminded 7 days before the new time
        at("2028-10-15T13:00:00Z");
        await updateService(context, service.id, { localDate: "2028-11-06" });
        await runAt("2028-10-15T13:10:00Z");
        expect(await runAt("2028-10-28T12:00:00Z")).toEqual([]);
        expect((await runAt("2028-10-30T12:00:00Z")).map(({ subject }) => subject)).toEqual([
            "Central Church: you serve in 7 days",
            "Central Church: you serve in 7 days",
        ]);

        // Changing the days applies to the reminders not yet sent; none turns them off
        await updateChurch(context.actor, church.id, { reminderDays: [3] });
        expect(await runAt("2028-11-03T12:00:00Z")).toHaveLength(2);
        expect(await runAt("2028-11-05T12:00:00Z")).toEqual([]);
        await updateChurch(context.actor, church.id, { reminderDays: [] });
        expect(await runAt("2028-11-03T12:30:00Z")).toEqual([]);
    });

    it("reminds again before the new time of a Service moved after its reminder went out, never twice for one time", async () => {
        const { context, service } = await publishedService();
        expect(await runAt("2028-10-28T12:00:00Z")).toHaveLength(2);
        // Moved a week later: the reminder sent was about the old time; the new time has its own
        at("2028-10-29T13:00:00Z");
        await updateService(context, service.id, { localDate: "2028-11-11" });
        await runAt("2028-10-29T13:10:00Z");
        expect(await runAt("2028-10-28T12:05:00Z")).toEqual([]);
        expect((await runAt("2028-11-04T12:00:00Z")).map(({ subject }) => subject)).toEqual([
            "Central Church: you serve in 7 days",
            "Central Church: you serve in 7 days",
        ]);
        expect(await runAt("2028-11-04T12:01:00Z")).toEqual([]);
    });

    it("sends nothing about a Person who declined, was removed, or whose Service was cancelled", async () => {
        const team = await publishedService();
        const own = await resolveChurchContext(team.joao.actor, { id: team.church.id });
        await respondToAssignment(own, team.key, team.assignments.joao, { response: "decline" });
        await removeAssignment(team.context, team.key, team.assignments.maria);
        await runAt("2028-10-15T13:00:00Z");
        expect(await runAt("2028-10-28T12:00:00Z")).toEqual([]);
    });

    it("sends nothing about a cancelled Service", async () => {
        const { context, service } = await publishedService();
        at("2028-10-16T12:00:00Z");
        await changeServiceStatus(context, service.id, "cancel");
        await runAt("2028-10-16T12:30:00Z");
        expect(await runAt("2028-10-28T12:00:00Z")).toEqual([]);
        expect(await runAt("2028-11-03T12:00:00Z")).toEqual([]);
    });

    it("waits for a change the Person has not been told yet, then reminds of what they were told", async () => {
        const { context, service } = await publishedService();
        // Moved one hour later just before the 7-day reminder: the reminder waits for the change's Notification, which
        // goes out after the quiet window, then the reminder is due 7 days before 10:00, more than 12 hours on
        at("2028-10-28T11:55:00Z");
        await updateService(context, service.id, { startTime: "10:00", endTime: "11:30" });
        expect(await runAt("2028-10-28T12:00:00Z")).toEqual([]);
        expect((await runAt("2028-10-28T12:05:00Z")).map(({ subject }) => subject)).toEqual([
            "Central Church: your Schedule changed",
            "Central Church: your Schedule changed",
        ]);
        expect(await runAt("2028-10-28T13:00:00Z")).toEqual([]);
    });
});

describe("The Ministry note", () => {
    it("appears in that Ministry's Assignment Notifications and reminders, as it reads when they are sent", async () => {
        const setup = await churchWithTwoMinistries();
        await updateMinistry(setup.context, setup.music.id, { note: "Arrive 30 minutes early." });
        const { told, context, music } = await publishedService({ setup });
        expect(told).toHaveLength(2);
        for (const notification of told) expect(notification.text).toContain("Note from Music: Arrive 30 minutes early.");

        await updateMinistry(context, music.id, { note: "Bring your own stand." });
        const reminders = await runAt("2028-10-28T12:00:00Z");
        expect(reminders).toHaveLength(2);
        for (const reminder of reminders) {
            expect(reminder.text).toContain("Note from Music: Bring your own stand.");
            expect(reminder.text).not.toContain("Arrive 30 minutes early.");
        }
        // Without a note, nothing is added
        await updateMinistry(context, music.id, { note: null });
        expect((await runAt("2028-11-03T12:00:00Z"))[0]!.text).not.toContain("Note from Music");
    });
});

/** A Church with a 2-day confirmation deadline and no reminders before Services, in the given time zone. */
async function churchWithDeadline(timeZone = "America/Sao_Paulo") {
    const setup = await churchWithTwoMinistries();
    await updateChurch(setup.context.actor, setup.church.id, { timeZone, confirmationDeadlineDays: 2, reminderDays: [] });
    return { ...setup, context: await resolveChurchContext(setup.context.actor, { id: setup.church.id }) };
}

describe("The confirmation deadline reminder", () => {
    it("reminds Pending Assignments at 09:00 local on the day before the deadline date, also past local midnight", async () => {
        // A Service at 00:30 on Saturday 2028-11-04: its deadline date is Thursday 2028-11-02, reminded on Wednesday the
        // 1st at 09:00 in São Paulo (12:00 UTC)
        await publishedService({ setup: await churchWithDeadline(), startTime: "00:30", endTime: "02:00" });
        expect(await runAt("2028-11-01T11:59:00Z")).toEqual([]);
        const reminders = await runAt("2028-11-01T12:00:00Z");
        expect(reminders.map(({ to }) => to).toSorted()).toEqual(["joao@example.com", "maria@example.com"]);
        const maria = reminders.find(({ to }) => to === "maria@example.com")!;
        expect(maria.subject).toBe("Central Church: please answer by Thursday, November 2");
        expect(maria.text).toContain("Awaiting your confirmation");
        expect(maria.text).toMatch(/\/respond\//);
        expect(maria.text).toMatch(/\/stop-reminders\//);
        expect(await runAt("2028-11-01T12:30:00Z")).toEqual([]);
    });

    it("finds the day before the deadline in a time zone a day ahead of UTC", async () => {
        // Kiritimati is UTC+14: 09:00 on Wednesday 2028-11-01 is 19:00 UTC on Tuesday the 31st
        await publishedService({ setup: await churchWithDeadline("Pacific/Kiritimati") });
        expect(await runAt("2028-10-31T18:59:00Z")).toEqual([]);
        expect(await runAt("2028-10-31T19:00:00Z")).toHaveLength(2);
    });

    it("is skipped when already past at communication, and dropped once answered", async () => {
        const late = await publishedService({ setup: await churchWithDeadline(), publishAt: "2028-11-01T13:00:00Z" });
        expect(await runAt("2028-11-01T13:30:00Z")).toEqual([]);
        expect(await runAt("2028-11-02T12:00:00Z")).toEqual([]);
        expect(late.told).toHaveLength(2);
    });

    it("is not sent once the Person answered", async () => {
        const { church, key, joao, assignments } = await publishedService({ setup: await churchWithDeadline() });
        const own = await resolveChurchContext(joao.actor, { id: church.id });
        await respondToAssignment(own, key, assignments.joao, { response: "confirm" });
        expect((await runAt("2028-11-01T12:00:00Z")).map(({ to }) => to)).toEqual(["maria@example.com"]);
    });
});

describe("Turning reminders off", () => {
    it("stops a Person's reminders, from their preferences or by a Church administrator, never essential Notifications", async () => {
        const { context, service, maria, joao } = await publishedService();
        at("2028-10-27T12:00:00Z");
        expect((await upcomingReminders(joao.actor)).reminders).toHaveLength(2);
        await updatePreferences(joao.actor, { receiveReminders: false });
        expect(await upcomingReminders(joao.actor)).toMatchObject({ complete: true, reminders: [] });
        expect(await getPreferences(joao.actor)).toMatchObject({ receiveReminders: false });
        // A Person without a login: their Church administrator does it for them
        expect(await updatePerson(context, maria.person.id, { receiveReminders: false })).toMatchObject({ receiveReminders: false });
        // A login's reminders are the person's own choice
        await expect(updatePerson(context, joao.person.id, { receiveReminders: true })).rejects.toMatchObject({
            status: 409,
            code: "PERSON_HAS_LOGIN",
        });
        expect(await runAt("2028-10-28T12:00:00Z")).toEqual([]);

        // A change still reaches both
        at("2028-10-29T12:00:00Z");
        await updateService(context, service.id, { startTime: "10:00", endTime: "11:30" });
        expect((await runAt("2028-10-29T12:10:00Z")).map(({ subject }) => subject)).toEqual([
            "Central Church: your Schedule changed",
            "Central Church: your Schedule changed",
        ]);

        // Turned back on, the reminders not yet sent follow
        await updatePreferences(joao.actor, { receiveReminders: true });
        expect((await runAt("2028-11-03T13:00:00Z")).map(({ to }) => to)).toEqual(["joao@example.com"]);
    });

    it("stops them from the link every reminder carries: opening it changes nothing, confirming does", async () => {
        const { maria } = await publishedService();
        const [reminder] = (await runAt("2028-10-28T12:00:00Z")).filter(({ to }) => to === "maria@example.com");
        const token = reminder!.text.match(/\/stop-reminders\/([\w-]+\.[\w-]+)/)![1]!;

        expect(await getStopReminders(null, token)).toEqual({ language: "en", person: { name: "Maria" }, receiveReminders: true });
        expect(await getStopReminders(null, token)).toMatchObject({ receiveReminders: true });
        expect(await confirmStopReminders(null, token)).toEqual({ language: "en", person: { name: "Maria" }, receiveReminders: false });
        // Already off: unchanged
        expect(await confirmStopReminders(null, token)).toMatchObject({ receiveReminders: false });
        expect((await runAt("2028-11-03T12:00:00Z")).map(({ to }) => to)).toEqual(["joao@example.com"]);
        expect(maria.person.id).toBe(token.split(".")[0]);
    });

    it("refuses an altered or unknown token, and an API key", async () => {
        const { maria, joao } = await publishedService();
        const token = stopRemindersToken(maria.person.id);
        await expect(getStopReminders(null, `${maria.person.id}.forged`)).rejects.toMatchObject({
            status: 404,
            code: "STOP_REMINDERS_LINK_NOT_FOUND",
        });
        await expect(confirmStopReminders(null, stopRemindersToken("00000000-0000-7000-8000-000000000000"))).rejects.toMatchObject({
            status: 404,
        });
        const { db } = await import("@/lib/db");
        const login = await db.person.findUniqueOrThrow({ where: { id: joao.person.id }, select: { userId: true } });
        await expect(confirmStopReminders(apiKeyActorFor({ id: login.userId! }), token)).rejects.toMatchObject({
            status: 403,
            code: "SESSION_REQUIRED",
        });
    });
});

describe("Upcoming Reminders", () => {
    it("refuses API keys even for the person who owns them", async () => {
        const { joao } = await publishedService();
        await expect(upcomingReminders(apiKeyActorFor({ id: joao.actor.userId }))).rejects.toMatchObject({
            status: 403,
            code: "SESSION_REQUIRED",
        });
    });
    it("returns only my next seven days without marking anything read or consuming delivery", async () => {
        const { joao, assignments, service } = await publishedService();
        const inbox = () => listMyNotifications(joao.actor, myNotificationsQuery.parse({}));
        const before = await inbox();
        at("2028-10-21T11:59:59Z");
        expect((await upcomingReminders(joao.actor)).reminders).toEqual([]);
        at("2028-10-21T12:00:00Z");
        const snapshot = await upcomingReminders(joao.actor);
        expect(snapshot).toMatchObject({
            asOf: "2028-10-21T12:00:00.000Z",
            through: "2028-10-28T12:00:00.000Z",
            complete: true,
            reminders: [
                {
                    id: expect.any(String),
                    kind: "reminder",
                    days: 7,
                    dueAt: "2028-10-28T12:00:00.000Z",
                    service: { id: service.id, timeZone: "America/Sao_Paulo" },
                    assignments: [{ assignmentId: assignments.joao }],
                },
            ],
        });
        expect(await upcomingReminders(joao.actor)).toEqual(snapshot);
        expect(await inbox()).toEqual(before);
        expect(await runAt("2028-10-28T12:00:00Z")).toHaveLength(2);
        at("2028-10-28T11:59:00Z");
        expect((await upcomingReminders(joao.actor)).reminders.map((r) => r.days)).toEqual([1]);
    });

    it("groups each lead time across Ministries and keeps only unanswered Assignments for the deadline", async () => {
        const setup = await churchWithDeadline();
        await updateChurch(setup.context.actor, setup.church.id, { reminderDays: [1, 3] });
        const { context, church, key, welcome, service, joao, assignments } = await publishedService({ setup });
        const welcomeKey = { serviceId: service.id, ministryId: welcome.id };
        const published = await publishPeople(context, welcomeKey, [joao.person.id]);
        const welcomeId = published.positions[0]!.assignments[0]!.id;
        await runAt("2028-10-15T13:00:00Z");
        at("2028-10-28T12:00:00Z");
        const read = async () => (await upcomingReminders(joao.actor)).reminders;
        const all = await read();
        expect(all.map((r) => r.days).sort()).toEqual([1, 3, null]);
        for (const item of all) expect(item.assignments).toHaveLength(2);
        const deadline = all.find((r) => r.kind === "deadlineReminder")!;
        expect(deadline).toMatchObject({ deadline: "2028-11-02", dueAt: "2028-11-01T12:00:00.000Z" });
        const own = await resolveChurchContext(joao.actor, { id: church.id });
        await respondToAssignment(own, key, assignments.joao, { response: "confirm" });
        expect((await read()).find((r) => r.id === deadline.id)).toMatchObject({
            assignments: [{ assignmentId: welcomeId, status: "pending" }],
        });
        await respondToAssignment(own, welcomeKey, welcomeId, { response: "decline" });
        expect(await read()).toMatchObject(
            [3, 1].map((days) => ({ days, assignments: [{ assignmentId: assignments.joao, status: "confirmed" }] })),
        );
    });

    it("replaces a moved occurrence only after communication and removes it on cancellation", async () => {
        const { context, service, joao } = await publishedService();
        at("2028-10-24T12:00:00Z");
        const read = async () => (await upcomingReminders(joao.actor)).reminders;
        const [initial] = await read();
        await updateService(context, service.id, { localDate: "2028-11-06" });
        expect(await read()).toEqual([]);
        await runAt("2028-10-24T12:11:00Z");
        expect(await read()).toMatchObject([{ id: expect.not.stringMatching(initial!.id), dueAt: "2028-10-30T12:00:00.000Z" }]);
        await changeServiceStatus(context, service.id, "cancel");
        expect(await read()).toEqual([]);
    });

    it("uses each Church's days and excludes a Link awaiting consent", async () => {
        const { church, joao } = await publishedService();
        const other = await churchWithTwoMinistries();
        await linkLogin({ id: joao.actor.userId }, other.church);
        await updateChurch(other.context.actor, other.church.id, { reminderDays: [5] });
        await notifyAssigned(other, [joao.person.id]);
        at("2028-10-24T12:00:00Z");
        const read = async () => (await upcomingReminders(joao.actor)).reminders.map((r) => [r.church.id, r.days]);
        expect(await read()).toEqual([
            [church.id, 7],
            [other.church.id, 5],
        ]);
        await updateChurch(other.context.actor, other.church.id, { requireConsent: true });
        expect(await read()).toEqual([[church.id, 7]]);
    });
});
