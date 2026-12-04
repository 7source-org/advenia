import { describe, expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { nameMinistryLeader } from "@/features/ministries/service";
import { exportOwnChurchData, exportPersonData, leaveChurch, removePerson } from "@/features/privacy/service";
import { getResponseLink } from "@/features/response-links/service";
import { addAssignment, publishSchedule, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { personWithoutLogin, queuedJobs } from "@/test/db/factories";
import { at, captureEmails, churchWithTwoMinistries, dispatchAndDeliver, loginIn, serviceFor } from "@/test/db/notifications";
import { deliveryLogQuery, myNotificationsQuery } from "./schemas";
import { deliverNotification, listDeliveryLog, listMyNotifications, runDueNotifications } from "./service";

const { sent } = captureEmails();

/** The Response link tokens in an e-mail, in the order of its Assignments. */
const tokensIn = (text: string) => [...text.matchAll(/\/respond\/([\w.-]+)/g)].map(([, token]) => token!);

describe("Notifications in Removal", () => {
    it("erases a removed Person's in-app Notifications and Response links, and shows their log entries as a removed person", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, music } = setup;
        const lucas = await loginIn(church, "Lucas", "lucas@example.com");
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: lucas.person.id, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        const [token] = tokensIn(sent[0]!.text);
        expect((await listMyNotifications(lucas.actor, myNotificationsQuery.parse({}))).pagination.total).toBe(1);

        await removePerson(context, lucas.person.id, { confirmation: "Lucas" });

        expect((await listMyNotifications(lucas.actor, myNotificationsQuery.parse({}))).pagination.total).toBe(0);
        await expect(getResponseLink(null, token!)).rejects.toMatchObject({ status: 404 });
        const { data } = await listDeliveryLog(context, deliveryLogQuery.parse({}));
        expect(data.map(({ channel, recipient }) => ({ channel, ...recipient }))).toEqual(
            expect.arrayContaining([
                { channel: "email", personId: null, name: null, kind: "person", address: null },
                { channel: "inApp", personId: null, name: null, kind: "person", address: null },
            ]),
        );
        expect(data.every(({ canResend }) => !canResend)).toBe(true);
    });

    it("sends nothing to a Person removed while their quiet window was open, nor what was queued for them", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, music } = setup;
        const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: maria.person.id, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);

        // Removed during the window: nothing goes out when it closes
        await removePerson(context, maria.person.id, { confirmation: "Maria" });
        at("2028-10-15T12:11:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        expect(sent).toHaveLength(0);
        expect((await listDeliveryLog(context, deliveryLogQuery.parse({}))).pagination.total).toBe(0);
    });

    it("never sends an e-mail still queued when its Person was removed", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, music } = setup;
        const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: maria.person.id, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        await runDueNotifications();
        const [job] = await queuedJobs("notification.deliver");

        await removePerson(context, maria.person.id, { confirmation: "Maria" });
        expect(await deliverNotification(job!)).toBe("skipped");
        expect(sent).toHaveLength(0);
        const [entry] = (await listDeliveryLog(context, deliveryLogQuery.parse({}))).data;
        expect(entry).toMatchObject({ status: "failed", recipient: { name: null, address: null } });
    });

    it("takes a removed decliner's name out of the leaders' Notifications", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, music } = setup;
        const lia = await loginIn(church, "Lia Leader", "lia@example.com");
        await nameMinistryLeader(context, music.id, { personId: lia.person.id });
        const rosa = await loginIn(church, "Rosa", "rosa@example.com");
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: rosa.person.id, positionId: implicitPositionId(music.id) });
        const schedule = await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        const own = await resolveChurchContext(rosa.actor, { id: church.id });
        await respondToAssignment(own, key, schedule.positions[0]!.assignments[0]!.id, { response: "decline" });
        at("2028-10-15T12:22:00Z");
        await dispatchAndDeliver();
        const declines = async () =>
            (await listMyNotifications(lia.actor, myNotificationsQuery.parse({}))).data.find(({ kind }) => kind === "declines")!;
        expect((await declines()).assignments[0]!.person).toBe("Rosa");

        await leaveChurch(rosa.actor, church.id, { confirmation: church.name });
        expect((await declines()).assignments[0]!.person).toBeNull();
        expect(JSON.stringify(await declines())).not.toContain("Rosa");
    });
});

describe("Notifications in exports", () => {
    it("includes the Person's Notifications and their Delivery log entries in both exports", async () => {
        const setup = await churchWithTwoMinistries();
        const { church, context, music } = setup;
        const lucas = await loginIn(church, "Lucas", "lucas@example.com");
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: lucas.person.id, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();

        const expected = [
            expect.objectContaining({
                kind: "assignments",
                read: false,
                assignments: [expect.objectContaining({ ministry: "Music", change: "added" })],
                deliveries: expect.arrayContaining([
                    expect.objectContaining({ channel: "email", recipient: "person", address: "lucas@example.com", status: "sent" }),
                    expect.objectContaining({ channel: "inApp", recipient: "person", address: null, status: "sent" }),
                ]),
            }),
        ];
        expect((await exportPersonData(context, lucas.person.id)).notifications).toEqual(expected);
        const [own] = await exportOwnChurchData(lucas.actor);
        expect(own!.notifications).toEqual(expected);
    });
});
