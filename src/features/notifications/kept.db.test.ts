import { describe, expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPerson, nameMinistryLeader } from "@/features/ministries/service";
import { updatePerson } from "@/features/persons/service";
import { addAssignment, publishSchedule, removeAssignment, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, reconcileChurchServiceTimeZoneRules } from "@/features/services/service";
import { createUnavailabilitySchema, updateUnavailabilitySchema } from "@/features/unavailability/schemas";
import {
    createChurchUnavailability,
    createMyUnavailability,
    deleteMyUnavailability,
    expireUnavailabilities,
    updateMyUnavailability,
} from "@/features/unavailability/service";
import { db } from "@/lib/db";
import {
    type NotificationChurch,
    at,
    captureEmails,
    churchWithTwoMinistries,
    dispatchAndDeliver,
    loginIn,
    serviceFor,
} from "@/test/db/notifications";
import { deliveryLogQuery, myNotificationsQuery } from "./schemas";
import { listDeliveryLog, listMyNotifications } from "./service";

// Telling leaders about Assignments kept over an Unavailability.

const { sent } = captureEmails();

const t = ((key: string) => key) as never;
const input = (value: Record<string, unknown>) => createUnavailabilitySchema(t).parse(value);
const changes = (value: Record<string, unknown>) => updateUnavailabilitySchema(t).parse(value);

type Login = Awaited<ReturnType<typeof loginIn>>;

/** Rosa on published Schedules of the Ministry on each date; her first Notifications go out (at 12:11). */
async function rosaScheduled({ church, context }: NotificationChurch, ministryId: string, dates: string[]) {
    const rosa = await loginIn(church, "Rosa", "rosa@example.com");
    const assignments: { key: { serviceId: string; ministryId: string }; id: string; service: { id: string } }[] = [];
    for (const localDate of dates) {
        const service = await serviceFor(context, [ministryId], localDate);
        const key = { serviceId: service.id, ministryId };
        await addAssignment(context, key, { personId: rosa.person.id, positionId: implicitPositionId(ministryId) });
        const schedule = await publishSchedule(context, key);
        assignments.push({ key, id: schedule.positions[0]!.assignments[0]!.id, service });
    }
    at("2028-10-15T12:11:00Z");
    await dispatchAndDeliver();
    sent.length = 0;
    const decline = async (index: number) => {
        const own = await resolveChurchContext(rosa.actor, { id: church.id });
        const { key, id } = assignments[index]!;
        return respondToAssignment(own, key, id, { response: "decline" });
    };
    return { rosa, assignments, decline };
}

const leaderOf = async ({ church, context }: NotificationChurch, ministryId: string): Promise<Login> => {
    const lia = await loginIn(church, "Lia Leader", "lia@example.com");
    await nameMinistryLeader(context, ministryId, { personId: lia.person.id });
    return lia;
};

describe("Telling leaders about Assignments kept over an Unavailability", () => {
    it("tells the leader of one declined and one kept in a single message, without the reason", async () => {
        const setup = await churchWithTwoMinistries();
        const lia = await leaderOf(setup, setup.music.id);
        const { rosa, decline } = await rosaScheduled(setup, setup.music.id, ["2028-11-04", "2028-11-11"]);

        at("2028-10-15T13:00:00Z");
        await createMyUnavailability(
            rosa.actor,
            input({ kind: "dates", startDate: "2028-11-04", endDate: "2028-11-11", reason: "Surgery" }),
        );
        at("2028-10-15T13:02:00Z");
        await decline(0);

        // The decline restarted the window the Unavailability opened
        at("2028-10-15T13:11:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        at("2028-10-15T13:12:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent).toHaveLength(1);
        const [email] = sent;
        expect(email!.to).toBe("lia@example.com");
        expect(email!.subject).toBe("Central Church: an Assignment was declined");
        expect(email!.text).toContain("Declined by Rosa");
        expect(email!.text).toContain("Rosa marked an Unavailability on Worship 2028-11-11 and kept the Assignment");
        expect(email!.text).not.toContain("Surgery");

        const { data } = await listMyNotifications(lia.actor, myNotificationsQuery.parse({}));
        expect(data).toHaveLength(1);
        expect(data[0]).toMatchObject({
            kind: "declines",
            assignments: [
                { change: "declined", service: "Worship 2028-11-04", person: "Rosa" },
                { change: "kept", service: "Worship 2028-11-11", person: "Rosa" },
            ],
        });
        expect(JSON.stringify(data)).not.toContain("Surgery");
    });

    it("tells of kept Assignments alone as unavailabilityKept, to the administrators when the Ministry has no leader", async () => {
        const setup = await churchWithTwoMinistries();
        const { rosa } = await rosaScheduled(setup, setup.welcome.id, ["2028-11-04", "2028-11-11"]);

        at("2028-10-15T13:00:00Z");
        await createMyUnavailability(rosa.actor, input({ kind: "weekly", weekday: 6, reason: "Night shifts" }));
        at("2028-10-15T13:10:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);

        const admin = await db.user.findUniqueOrThrow({ where: { id: setup.context.actor.userId }, select: { email: true } });
        expect(sent.map(({ to }) => to)).toEqual([admin.email]);
        // The Church's language for an administrator without one of their own
        expect(sent[0]!.subject).toBe("Central Church: 2 escalações foram mantidas apesar de uma indisponibilidade");
        expect(sent[0]!.text).toContain("Rosa marcou uma indisponibilidade em Worship 2028-11-04 e manteve a escalação");
        expect(sent[0]!.text).toContain("Rosa marcou uma indisponibilidade em Worship 2028-11-11 e manteve a escalação");
        expect(sent[0]!.text).not.toContain("Night shifts");
        const { data } = await listMyNotifications(setup.context.actor, myNotificationsQuery.parse({}));
        expect(data[0]).toMatchObject({ kind: "unavailabilityKept", assignments: [{ change: "kept" }, { change: "kept" }] });
    });

    it("tells only of declines when everything was declined from the offer", async () => {
        const setup = await churchWithTwoMinistries();
        const lia = await leaderOf(setup, setup.music.id);
        const { rosa, decline } = await rosaScheduled(setup, setup.music.id, ["2028-11-04", "2028-11-11"]);

        at("2028-10-15T13:00:00Z");
        await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04", endDate: "2028-11-11" }));
        await decline(0);
        await decline(1);
        at("2028-10-15T13:10:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);

        expect(sent[0]!.subject).toBe("Central Church: 2 Assignments were declined");
        expect(sent[0]!.text).not.toContain("kept");
        const { data } = await listMyNotifications(lia.actor, myNotificationsQuery.parse({}));
        expect(data[0]).toMatchObject({ kind: "declines", assignments: [{ change: "declined" }, { change: "declined" }] });
    });

    it("drops a kept Assignment whose Service was cancelled during the window", async () => {
        const setup = await churchWithTwoMinistries();
        await leaderOf(setup, setup.music.id);
        const { rosa, assignments } = await rosaScheduled(setup, setup.music.id, ["2028-11-04"]);

        at("2028-10-15T13:00:00Z");
        await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04" }));
        await changeServiceStatus(setup.context, assignments[0]!.service.id, "cancel");
        at("2028-10-15T13:10:00Z");
        await dispatchAndDeliver();

        // Rosa hears of the cancellation; her leader hears nothing about the kept Assignment
        expect(sent.map(({ to }) => to)).toEqual(["rosa@example.com"]);
    });

    it("tells of an edit only the Assignment it newly covers", async () => {
        const setup = await churchWithTwoMinistries();
        const lia = await leaderOf(setup, setup.music.id);
        const { rosa } = await rosaScheduled(setup, setup.music.id, ["2028-11-04", "2028-11-11"]);
        const declared = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04" }));
        at("2028-10-15T12:30:00Z");
        await dispatchAndDeliver();
        sent.length = 0;

        await updateMyUnavailability(rosa.actor, declared.id, changes({ endDate: "2028-11-11" }));
        at("2028-10-15T12:40:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);

        const { data } = await listMyNotifications(lia.actor, myNotificationsQuery.parse({}));
        expect(data[0]).toMatchObject({ kind: "unavailabilityKept", assignments: [{ service: "Worship 2028-11-11" }] });
    });

    it("withdraws what a deleted or narrowed Unavailability no longer covers, unless another of theirs still does", async () => {
        const setup = await churchWithTwoMinistries();
        const lia = await leaderOf(setup, setup.music.id);
        const { rosa } = await rosaScheduled(setup, setup.music.id, ["2028-11-04", "2028-11-11", "2028-11-18"]);

        at("2028-10-15T13:00:00Z");
        const narrowed = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04", endDate: "2028-11-11" }));
        const deleted = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04" }));
        const gone = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-18" }));
        await updateMyUnavailability(rosa.actor, narrowed.id, changes({ endDate: null }));
        await deleteMyUnavailability(rosa.actor, deleted.id);
        await deleteMyUnavailability(rosa.actor, gone.id);
        at("2028-10-15T13:10:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);

        // 11-04 is still covered by the narrowed one; 11-11 and 11-18 no longer by any of hers
        const { data } = await listMyNotifications(lia.actor, myNotificationsQuery.parse({}));
        expect(data).toHaveLength(1);
        expect(data[0]!.assignments).toEqual([expect.objectContaining({ change: "kept", service: "Worship 2028-11-04" })]);
    });

    it("waits for a Service's hours under review before telling of the Assignment kept there", async () => {
        const setup = await churchWithTwoMinistries();
        const lia = await leaderOf(setup, setup.music.id);
        const { rosa } = await rosaScheduled(setup, setup.music.id, ["2028-11-04"]);
        await reconcileChurchServiceTimeZoneRules(setup.church.id, {
            version: "9999y",
            resolve: (date, time) => ({ date, time, instant: null, offsets: ["-03:00", "-02:00"] }),
        });

        at("2028-10-15T13:00:00Z");
        const declared = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04" }));
        expect(declared.affectedAssignments).toHaveLength(1);
        at("2028-10-15T13:10:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);

        await reconcileChurchServiceTimeZoneRules(setup.church.id, {
            version: "9999z",
            resolve: (date, time) => ({ date, time, instant: new Date(`${date}T${time}:00-03:00`), offsets: [] }),
        });
        at("2028-10-15T13:20:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        const { data } = await listMyNotifications(lia.actor, myNotificationsQuery.parse({}));
        expect(data[0]).toMatchObject({ kind: "unavailabilityKept", assignments: [{ service: "Worship 2028-11-04" }] });
    });

    it("drops a kept Assignment removed, or whose person's Link was deactivated, during the window", async () => {
        const setup = await churchWithTwoMinistries();
        await leaderOf(setup, setup.music.id);
        const { rosa, assignments } = await rosaScheduled(setup, setup.music.id, ["2028-11-04", "2028-11-11"]);
        const sam = await loginIn(setup.church, "Sam", "sam@example.com");
        const key = assignments[1]!.key;
        await addAssignment(setup.context, key, { personId: sam.person.id, positionId: implicitPositionId(setup.music.id) });
        await publishSchedule(setup.context, key);
        at("2028-10-15T12:30:00Z");
        await dispatchAndDeliver();
        sent.length = 0;

        at("2028-10-15T13:00:00Z");
        await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04" }));
        await createMyUnavailability(sam.actor, input({ kind: "dates", startDate: "2028-11-11" }));
        await removeAssignment(setup.context, assignments[0]!.key, assignments[0]!.id);
        await updatePerson(setup.context, sam.person.id, { active: false });
        at("2028-10-15T13:10:00Z");
        await dispatchAndDeliver();

        // Rosa hears she was removed; the leader hears of nothing kept
        expect(sent.map(({ to }) => to)).toEqual(["rosa@example.com"]);
    });

    it("tells nobody when an Unavailability is deleted, recorded by a leader, edited by the person when a Church's, or expires", async () => {
        const setup = await churchWithTwoMinistries();
        const lia = await leaderOf(setup, setup.music.id);
        const { rosa } = await rosaScheduled(setup, setup.music.id, ["2028-11-04"]);
        const liaContext = await resolveChurchContext(lia.actor, { id: setup.church.id });
        await addMinistryPerson(setup.context, setup.music.id, { personId: rosa.person.id });

        const recorded = await createChurchUnavailability(liaContext, rosa.person.id, input({ kind: "dates", startDate: "2028-11-04" }));
        await updateMyUnavailability(rosa.actor, recorded.id, changes({ reason: "Trip" }));
        const own = await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-20" }));
        await deleteMyUnavailability(rosa.actor, own.id);
        await expireUnavailabilities();
        at("2028-10-15T13:00:00Z");

        expect(await dispatchAndDeliver()).toEqual([]);
    });

    it("lists the message in the Delivery log for the Ministry's leaders and the administrators, filterable by Ministry", async () => {
        const setup = await churchWithTwoMinistries();
        const lia = await leaderOf(setup, setup.music.id);
        const welcomeLeader = await loginIn(setup.church, "Wes Leader", "wes@example.com");
        await nameMinistryLeader(setup.context, setup.welcome.id, { personId: welcomeLeader.person.id });
        const { rosa } = await rosaScheduled(setup, setup.music.id, ["2028-11-04"]);
        await createMyUnavailability(rosa.actor, input({ kind: "dates", startDate: "2028-11-04" }));
        at("2028-10-15T12:30:00Z");
        await dispatchAndDeliver();

        const log = async (actor: Login["actor"], query: Record<string, string> = {}) =>
            (await listDeliveryLog(await resolveChurchContext(actor, { id: setup.church.id }), deliveryLogQuery.parse(query))).data.filter(
                ({ kind }) => kind === "unavailabilityKept",
            );
        expect(await log(lia.actor)).toEqual([
            expect.objectContaining({ channel: "email", recipient: expect.objectContaining({ name: "Lia Leader" }) }),
            expect.objectContaining({ channel: "inApp" }),
        ]);
        expect(await log(setup.context.actor, { ministryId: setup.music.id })).toHaveLength(2);
        expect(await log(setup.context.actor, { ministryId: setup.welcome.id })).toEqual([]);
        expect(await log(welcomeLeader.actor)).toEqual([]);
    });
});
