import { describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { recordAssignmentNotifications, runDueNotifications } from "@/features/notifications/service";
import { lockChurch } from "@/features/persons/service";
import { createPosition } from "@/features/positions/service";
import {
    addAssignment,
    moveAssignment,
    publishSchedule,
    removeAssignment,
    removeSchedule,
    respondToAssignment,
} from "@/features/schedules/service";
import { changeServiceStatus, resolveServiceTime, updateService } from "@/features/services/service";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import { personWithoutLogin } from "@test/db/factories";
import {
    type NotificationChurch,
    at,
    captureEmails,
    churchWithTwoMinistries,
    dispatchAndDeliver,
    loginIn,
    serviceFor,
} from "@test/db/notifications";

const { sent } = captureEmails();

/** The e-mails sent to an address, their text with the narrow spaces of formatted hours made plain. */
const to = (address: string) =>
    sent.filter((email) => email.to === address).map((email) => ({ ...email, text: email.text.replace(/[\u2009\u202f]/g, " ") }));

/**
 * A published Music Schedule on Saturday 2028-11-04 (Keyboard and Vocals): Maria on Keyboard, João on Vocals and Ana on
 * Keyboard, all writing in English, whose first Notification already went out at 12:11.
 */
async function publishedTeam(setup?: NotificationChurch) {
    const { church, context, music, welcome } = setup ?? (await churchWithTwoMinistries());
    const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 2 });
    const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 2 });
    const service = await serviceFor(context, [music.id], "2028-11-04", "Sabbath worship", { [music.id]: [keyboard.id, vocals.id] });
    const key = { serviceId: service.id, ministryId: music.id };
    const people = {
        maria: await personWithoutLogin(church, { name: "Maria", email: "maria@example.com", language: "en" }),
        joao: await loginIn(church, "João", "joao@example.com"),
        ana: await personWithoutLogin(church, { name: "Ana", email: "ana@example.com", language: "en" }),
        pedro: await personWithoutLogin(church, { name: "Pedro", email: "pedro@example.com", language: "en" }),
    };
    await addAssignment(context, key, { personId: people.maria.person.id, positionId: keyboard.id });
    await addAssignment(context, key, { personId: people.joao.person.id, positionId: vocals.id });
    await addAssignment(context, key, { personId: people.ana.person.id, positionId: keyboard.id });
    const published = await publishSchedule(context, key);
    const assignmentOf = (personId: string) =>
        published.positions.flatMap(({ assignments }) => assignments).find(({ person }) => person?.personId === personId)!.id;
    at("2028-10-15T12:11:00Z");
    expect(await dispatchAndDeliver()).toEqual(["sent", "sent", "sent"]);
    sent.length = 0;
    return {
        church,
        context,
        music,
        welcome,
        keyboard,
        vocals,
        service,
        key,
        people,
        assignments: {
            maria: assignmentOf(people.maria.person.id),
            joao: assignmentOf(people.joao.person.id),
            ana: assignmentOf(people.ana.person.id),
        },
    };
}

describe("Edits to a published Schedule", () => {
    it("tells only the Persons an edit affects, after the quiet window, against what they were told", async () => {
        const { context, key, keyboard, vocals, people, assignments } = await publishedTeam();
        at("2028-10-15T13:00:00Z");
        await addAssignment(context, key, { personId: people.pedro.person.id, positionId: vocals.id });
        await moveAssignment(context, key, assignments.maria, { positionId: vocals.id });
        await removeAssignment(context, key, assignments.joao);

        at("2028-10-15T13:09:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        at("2028-10-15T13:10:00Z");
        expect(await dispatchAndDeliver()).toHaveLength(3);
        expect(to("ana@example.com")).toHaveLength(0);

        const [pedro] = to("pedro@example.com");
        expect(pedro!.subject).toBe("Central Church: your Schedule");
        expect(pedro!.text).toContain("Music · Vocals");

        const [maria] = to("maria@example.com");
        expect(maria!.subject).toBe("Central Church: your Schedule changed");
        expect(maria!.text).toContain("Changed");
        expect(maria!.text).toContain("Music · Vocals");
        expect(maria!.text).toContain("Before: Saturday, November 4 · 9:00 – 10:30 AM · Music · Keyboard");

        const [joao] = to("joao@example.com");
        expect(joao!.subject).toBe("Central Church: your Schedule changed");
        expect(joao!.text).toContain("Removed from the Schedule");
        expect(joao!.text).toContain("Music · Vocals");

        // What they were told now includes the edits: moving Maria back is a new change
        at("2028-10-15T14:00:00Z");
        await moveAssignment(context, key, assignments.maria, { positionId: keyboard.id });
        at("2028-10-15T14:10:00Z");
        await dispatchAndDeliver();
        expect(to("maria@example.com")).toHaveLength(2);
        expect(to("maria@example.com")[1]!.text).toContain("Before: Saturday, November 4 · 9:00 – 10:30 AM · Music · Vocals");
    });

    it("sends nothing when an edit is undone within the quiet window", async () => {
        const { context, key, keyboard, vocals, people, assignments } = await publishedTeam();
        at("2028-10-15T13:00:00Z");
        await moveAssignment(context, key, assignments.maria, { positionId: vocals.id });
        await removeAssignment(context, key, assignments.joao);
        at("2028-10-15T13:05:00Z");
        await moveAssignment(context, key, assignments.maria, { positionId: keyboard.id });
        await addAssignment(context, key, { personId: people.joao.person.id, positionId: vocals.id });

        at("2028-10-15T13:30:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        expect(sent).toHaveLength(0);

        // João's new Assignment is the one he was told about: removing it later says so
        at("2028-10-15T14:00:00Z");
        const schedule = await addAssignment(context, key, { personId: people.joao.person.id, positionId: vocals.id });
        const joaoNow = schedule.positions
            .flatMap(({ assignments }) => assignments)
            .find(({ person }) => person?.personId === people.joao.person.id)!;
        await removeAssignment(context, key, joaoNow.id);
        at("2028-10-15T14:10:00Z");
        await dispatchAndDeliver();
        expect(to("joao@example.com").map(({ text }) => text.includes("Removed from the Schedule"))).toEqual([true]);
    });

    it("keeps one window per Person through concurrent edits", async () => {
        const { context, key, vocals, people, assignments } = await publishedTeam();
        at("2028-10-15T13:00:00Z");
        await Promise.all([
            moveAssignment(context, key, assignments.ana, { positionId: vocals.id }),
            addAssignment(context, key, { personId: people.pedro.person.id, positionId: vocals.id }),
        ]);
        at("2028-10-15T13:08:00Z");
        await removeAssignment(context, key, assignments.maria);
        at("2028-10-15T13:10:00Z");
        expect(await dispatchAndDeliver()).toHaveLength(2);
        at("2028-10-15T13:18:00Z");
        expect(await dispatchAndDeliver()).toHaveLength(1);
        expect(sent.map(({ to }) => to).toSorted()).toEqual(["ana@example.com", "maria@example.com", "pedro@example.com"]);
    });

    it("lets a change wait for its Church before the dispatcher takes what is pending, never each for the other", async () => {
        const { church, context, key, vocals, people, assignments } = await publishedTeam();
        at("2028-10-15T13:00:00Z");
        await moveAssignment(context, key, assignments.ana, { positionId: vocals.id });
        at("2028-10-15T13:10:00Z");

        const failed = vi.spyOn(logger, "error");
        // A change holding its Church, caught between taking it and extending the window, while the dispatcher runs
        const { dispatching } = await db.$transaction(
            async (tx) => {
                await lockChurch(tx, church.id);
                const dispatching = runDueNotifications();
                dispatching.catch(() => undefined);
                await expect
                    .poll(
                        async () => {
                            const [{ count }] = await db.$queryRaw<[{ count: number }]>`
                                SELECT count(*)::int AS count FROM pg_stat_activity
                                WHERE datname = current_database() AND wait_event_type = 'Lock'`;
                            return count;
                        },
                        { timeout: 5_000, interval: 20 },
                    )
                    .toBeGreaterThan(0);
                await recordAssignmentNotifications(tx, church.id, [{ personId: people.ana.person.id, assignmentIds: [assignments.ana] }]);
                return { dispatching };
            },
            { timeout: 15_000 },
        );

        // The change came first: its window is respected, and one message goes out after it
        expect(await dispatching).toBe(0);
        expect(failed).not.toHaveBeenCalled();
        expect(sent).toEqual([]);
        at("2028-10-15T13:21:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(to("ana@example.com")).toHaveLength(1);
    });

    it("leaves the Persons of other Ministries untouched", async () => {
        const setup = await churchWithTwoMinistries();
        const { context, welcome, people, service } = await publishedTeam(setup);
        const welcomeKey = { serviceId: service.id, ministryId: welcome.id };
        await updateService(context, service.id, {
            ministries: [
                ...(await resolveMusicPlan(setup, service.id)),
                { ministryId: welcome.id, positions: [{ positionId: `implicit:${welcome.id}` }] },
            ],
        });
        sent.length = 0;
        at("2028-10-15T13:00:00Z");
        await addAssignment(context, welcomeKey, { personId: people.pedro.person.id, positionId: `implicit:${welcome.id}` });
        await publishSchedule(context, welcomeKey);
        at("2028-10-15T13:10:00Z");
        await dispatchAndDeliver();
        expect(sent.map(({ to }) => to)).toEqual(["pedro@example.com"]);
    });
});

/** The Music Ministry's current plan in a Service, to keep it while adding another Ministry. */
async function resolveMusicPlan({ context, music }: NotificationChurch, serviceId: string) {
    const { getService } = await import("@/features/services/service");
    const service = await getService(context, serviceId);
    return service.ministries
        .filter(({ ministryId }) => ministryId === music.id)
        .map(({ ministryId, positions }) => ({ ministryId, positions: positions.map(({ positionId }) => ({ positionId })) }));
}

describe("Rescheduling a published Service", () => {
    it("tells its Persons who did not decline the new date and hours", async () => {
        const team = await publishedTeam();
        const { context, service } = team;
        // João declines: he hears nothing more about this Service (the decline goes to the administrators)
        await joaoResponds(team, "decline");
        at("2028-10-15T12:30:00Z");
        await dispatchAndDeliver();
        sent.length = 0;

        at("2028-10-15T13:00:00Z");
        await updateService(context, service.id, { localDate: "2028-11-05", startTime: "18:00", endTime: "19:30" });
        at("2028-10-15T13:10:00Z");
        await dispatchAndDeliver();
        expect(sent.map(({ to }) => to).toSorted()).toEqual(["ana@example.com", "maria@example.com"]);
        const [maria] = to("maria@example.com");
        expect(maria!.subject).toBe("Central Church: your Schedule changed");
        expect(maria!.text).toContain("Sunday, November 5 · 6:00 – 7:30 PM");
        expect(maria!.text).toContain("Before: Saturday, November 4 · 9:00 – 10:30 AM · Music · Keyboard");
    });

    it("waits for hours under review to be resolved, then tells the resolved hours", async () => {
        const setup = await churchWithTwoMinistries();
        await updateChurch(setup.context.actor, setup.church.id, { timeZone: "America/New_York" });
        const context = await resolveChurchContext(setup.context.actor, { id: setup.church.id });
        const { service } = await publishedTeam({ ...setup, context });

        at("2028-10-15T13:00:00Z");
        const moved = await updateService(context, service.id, { localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" });
        expect(moved.timeStatus).toBe("pending");
        at("2028-10-15T14:00:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);

        await resolveServiceTime(context, service.id, { start: { kind: "offset", offset: "-04:00" } });
        at("2028-10-15T14:10:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent", "sent", "sent"]);
        expect(to("maria@example.com")[0]!.text).toContain("Sunday, November 5 · 1:30 – 3:00 AM");
    });
});

/** João answers his Assignment in the app. */
async function joaoResponds(team: Awaited<ReturnType<typeof publishedTeam>>, response: "confirm" | "decline") {
    const context = await resolveChurchContext(team.people.joao.actor, { id: team.church.id });
    return respondToAssignment(context, team.key, team.assignments.joao, { response });
}

describe("Cancelling a Service and removing a Schedule", () => {
    it("tells the Persons at once and drops their pending edits; republishing after a reopen tells them again", async () => {
        const team = await publishedTeam();
        const { context, key, vocals, assignments, service } = team;
        await joaoResponds(team, "decline");
        at("2028-10-15T13:00:00Z");
        await moveAssignment(context, key, assignments.maria, { positionId: vocals.id });
        at("2028-10-15T13:01:00Z");
        await changeServiceStatus(context, service.id, "cancel");
        expect(await dispatchAndDeliver()).toEqual(["sent", "sent"]);
        expect(sent.map(({ to }) => to).toSorted()).toEqual(["ana@example.com", "maria@example.com"]);
        expect(to("maria@example.com")[0]!.subject).toBe("Central Church: your Schedule changed");
        expect(to("maria@example.com")[0]!.text).toContain("Service cancelled");
        // As told: Keyboard, not the pending move to Vocals
        expect(to("maria@example.com")[0]!.text).toContain("Music · Keyboard");
        at("2028-10-15T13:30:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);

        sent.length = 0;
        await changeServiceStatus(context, service.id, "reopen");
        at("2028-10-15T14:00:00Z");
        await publishSchedule(context, key);
        at("2028-10-15T14:10:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent", "sent"]);
        expect(to("maria@example.com")[0]!.subject).toBe("Central Church: your Schedule");
        expect(to("maria@example.com")[0]!.text).toContain("Music · Vocals");
    });

    it("tells the Persons of a removed Schedule at once", async () => {
        const { context, key } = await publishedTeam();
        at("2028-10-15T13:00:00Z");
        await removeSchedule(context, key);
        expect(await dispatchAndDeliver()).toEqual(["sent", "sent", "sent"]);
        expect(to("joao@example.com")[0]!.text).toContain("Removed from the Schedule");
        expect(to("joao@example.com")[0]!.text).toContain("Music · Vocals");
    });

    it("says nothing about a cancellation to a Person who had not been told yet", async () => {
        const { church, context, music } = await churchWithTwoMinistries();
        const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: maria.person.id, positionId: `implicit:${music.id}` });
        await publishSchedule(context, key);
        at("2028-10-15T12:02:00Z");
        await changeServiceStatus(context, service.id, "cancel");
        at("2028-10-15T12:30:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
    });
});
