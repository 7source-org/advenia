import { describe, expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { nameMinistryLeader } from "@/features/ministries/service";
import { addAssignment, publishSchedule, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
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
import { myNotificationsQuery } from "./schemas";
import { listMyNotifications } from "./service";

const { sent } = captureEmails();

const to = (address: string) => sent.filter((email) => email.to === address);

type Login = Awaited<ReturnType<typeof loginIn>>;

/** Puts these logins on a published Schedule of the Ministry and lets their first Notification go out (at 12:11). */
async function publishedWith({ context }: NotificationChurch, ministryId: string, logins: Login[], localDate = "2028-11-04") {
    const service = await serviceFor(context, [ministryId], localDate);
    const key = { serviceId: service.id, ministryId };
    for (const { person } of logins) await addAssignment(context, key, { personId: person.id, positionId: implicitPositionId(ministryId) });
    const schedule = await publishSchedule(context, key);
    at("2028-10-15T12:11:00Z");
    await dispatchAndDeliver();
    sent.length = 0;
    const assignmentOf = (login: Login) =>
        schedule.positions.flatMap(({ assignments }) => assignments).find(({ person }) => person?.personId === login.person.id)!.id;
    return {
        decline: async (login: Login) => {
            const own = await resolveChurchContext(login.actor, { id: context.church.id });
            return respondToAssignment(own, key, assignmentOf(login), { response: "decline" });
        },
        confirm: async (login: Login) => {
            const own = await resolveChurchContext(login.actor, { id: context.church.id });
            return respondToAssignment(own, key, assignmentOf(login), { response: "confirm" });
        },
    };
}

describe("Telling leaders about declines", () => {
    it("groups the declines of the quiet window into one message per leader", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, music } = setup;
        const lia = await loginIn(church, "Lia Leader", "lia@example.com");
        const leo = await loginIn(church, "Leo Leader", "leo@example.com");
        for (const leader of [lia, leo]) await nameMinistryLeader(context, music.id, { personId: leader.person.id });
        const singers = [
            await loginIn(church, "Rosa", "rosa@example.com"),
            await loginIn(church, "Tomás", "tomas@example.com"),
            await loginIn(church, "Vera", "vera@example.com"),
            await loginIn(church, "Yuri", "yuri@example.com"),
        ];
        const schedule = await publishedWith(setup, music.id, singers);

        at("2028-10-15T13:00:00Z");
        await schedule.decline(singers[0]!);
        at("2028-10-15T13:02:00Z");
        await schedule.decline(singers[1]!);
        await schedule.confirm(singers[3]!);
        at("2028-10-15T13:04:00Z");
        await schedule.decline(singers[2]!);

        at("2028-10-15T13:13:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        at("2028-10-15T13:14:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent", "sent"]);
        for (const address of ["lia@example.com", "leo@example.com"]) {
            const [email] = to(address);
            expect(email!.subject).toBe("Central Church: 3 Assignments were declined");
            for (const name of ["Rosa", "Tomás", "Vera"]) expect(email!.text).toContain(`Declined by ${name}`);
            expect(email!.text).not.toContain("Yuri");
            expect(email!.text).toContain("/schedules");
        }
        // The decliners themselves hear nothing about it
        expect(sent.map(({ to }) => to).toSorted()).toEqual(["leo@example.com", "lia@example.com"]);

        const { data } = await listMyNotifications(lia.actor, myNotificationsQuery.parse({}));
        expect(data[0]).toMatchObject({ kind: "declines", assignments: [{ change: "declined", ministry: "Music" }, {}, {}] });
    });

    it("tells the Church administrators when the Ministry has no leader", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, welcome } = setup;
        const ana = await loginIn(church, "Ana", "ana@example.com");
        const schedule = await publishedWith(setup, welcome.id, [ana]);
        await schedule.decline(ana);
        at("2028-10-15T12:30:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        const admin = await db.user.findUniqueOrThrow({ where: { id: context.actor.userId }, select: { email: true } });
        expect(sent[0]!.to).toBe(admin.email);
        // The Church's language for an administrator without one of their own
        expect(sent[0]!.subject).toBe("Central Church: uma escalação foi recusada");
        expect(sent[0]!.text).toContain("Recusada por Ana");
    });

    it("never tells a leader about their own decline", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, music } = setup;
        const lia = await loginIn(church, "Lia Leader", "lia@example.com");
        const leo = await loginIn(church, "Leo Leader", "leo@example.com");
        for (const leader of [lia, leo]) await nameMinistryLeader(context, music.id, { personId: leader.person.id });
        const schedule = await publishedWith(setup, music.id, [lia]);
        await schedule.decline(lia);
        at("2028-10-15T12:30:00Z");
        await dispatchAndDeliver();
        expect(sent.map(({ to }) => to)).toEqual(["leo@example.com"]);
        expect(sent[0]!.text).toContain("Declined by Lia Leader");
    });

    it("gives a leader of two Ministries one message with the declines of both", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, music, welcome } = setup;
        const lia = await loginIn(church, "Lia Leader", "lia@example.com");
        for (const ministry of [music, welcome]) await nameMinistryLeader(context, ministry.id, { personId: lia.person.id });
        const rosa = await loginIn(church, "Rosa", "rosa@example.com");
        const tomas = await loginIn(church, "Tomás", "tomas@example.com");
        const inMusic = await publishedWith(setup, music.id, [rosa]);
        at("2028-10-15T12:00:00Z");
        const inWelcome = await publishedWith(setup, welcome.id, [tomas], "2028-11-11");
        at("2028-10-15T13:00:00Z");
        await inMusic.decline(rosa);
        await inWelcome.decline(tomas);
        at("2028-10-15T13:10:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent[0]!.subject).toBe("Central Church: 2 Assignments were declined");
        expect(sent[0]!.text).toContain("Music");
        expect(sent[0]!.text).toContain("Welcome");
    });
});
