import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { updatePreferences } from "@/features/preferences/service";
import { addAssignment, publishSchedule, removeAssignment, removeSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, resolveServiceTime, updateService } from "@/features/services/service";
import { db } from "@/lib/db";
import { apiKeyActorFor, deactivateLink, personWithoutLogin } from "@/test/db/factories";
import { at, captureEmails, churchWithTwoMinistries, dispatchAndDeliver, loginIn, serviceFor } from "@/test/db/notifications";
import { confirmResponseLink, declineResponseLink, expireResponseLinks, getResponseLink } from "./service";

const { sent } = captureEmails();

/** The Response link tokens in an e-mail, in the order of its Assignments. */
const tokensIn = (text: string) => [...text.matchAll(/\/respond\/([\w.-]+)/g)].map(([, token]) => token!);

/** Maria (no login, English) on the Music Schedule of Saturday 2028-11-04 09:00–10:30, told at 12:11 with her link. */
async function mariaWithLink({ deadlineDays = null as number | null } = {}) {
    const setup = await churchWithTwoMinistries();
    if (deadlineDays !== null) await updateChurch(setup.context.actor, setup.church.id, { confirmationDeadlineDays: deadlineDays });
    const context = await resolveChurchContext(setup.context.actor, { id: setup.church.id });
    const maria = await personWithoutLogin(setup.church, { name: "Maria", email: "maria@example.com", language: "en" });
    const service = await serviceFor(context, [setup.music.id], "2028-11-04", "Sabbath worship");
    const key = { serviceId: service.id, ministryId: setup.music.id };
    await addAssignment(context, key, { personId: maria.person.id, positionId: implicitPositionId(setup.music.id) });
    const schedule = await publishSchedule(context, key);
    at("2028-10-15T12:11:00Z");
    await dispatchAndDeliver();
    // The publication's e-mail (an earlier Church's cancellation may go out in the same run)
    const email = sent.find(({ to, subject }) => to === "maria@example.com" && subject === "Central Church: your Schedule");
    const [token] = tokensIn(email!.text);
    sent.length = 0;
    const assignmentId = schedule.positions[0]!.assignments[0]!.id;
    return { ...setup, context, maria, service, key, token: token!, assignmentId };
}

const answers = (assignmentId: string) =>
    db.auditLog.count({ where: { entityId: assignmentId, action: { in: ["assignment.confirm", "assignment.decline"] } } });

describe("Opening a Response link", () => {
    it("gives every Assignment of a Notification its own link", async () => {
        const { church, context, music, welcome } = await churchWithTwoMinistries();
        const maria = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const service = await serviceFor(context, [music.id, welcome.id], "2028-11-04");
        for (const ministryId of [music.id, welcome.id]) {
            const key = { serviceId: service.id, ministryId };
            await addAssignment(context, key, { personId: maria.person.id, positionId: implicitPositionId(ministryId) });
            await publishSchedule(context, key);
        }
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        const tokens = tokensIn(sent[0]!.text);
        expect(tokens).toHaveLength(2);
        expect(new Set(tokens).size).toBe(2);
        const views = await Promise.all(tokens.map((token) => getResponseLink(null, token)));
        expect(views.map(({ assignment }) => assignment?.ministry).toSorted()).toEqual(["Music", "Welcome"]);
    });

    it("shows the Assignment without answering it", async () => {
        const { token, assignmentId } = await mariaWithLink();
        const view = await getResponseLink(null, token);
        expect(view).toMatchObject({
            state: "open",
            language: "en",
            church: { name: "Central Church" },
            person: { name: "Maria" },
            assignment: {
                id: assignmentId,
                service: "Sabbath worship",
                ministry: "Music",
                position: null,
                startsAt: new Date("2028-11-04T12:00:00Z"),
                timeZone: "America/Sao_Paulo",
                status: "pending",
                outdated: false,
                overdue: false,
                canConfirm: true,
                canDecline: true,
                unavailable: null,
            },
        });
        // Opening it again (an e-mail scanner, a second click) changes nothing either
        expect(await getResponseLink(null, token)).toEqual(view);
        expect(await answers(assignmentId)).toBe(0);
    });

    it("refuses an unknown or altered token, and API keys", async () => {
        const { token, context } = await mariaWithLink();
        const [id, signature] = token.split(".");
        for (const bad of ["nonsense", `${id}.${signature!.slice(1)}x`, `${id}`, `${id}.${signature}.extra`]) {
            await expect(getResponseLink(null, bad)).rejects.toMatchObject({ status: 404, code: "RESPONSE_LINK_NOT_FOUND" });
        }
        const admin = await db.user.findUniqueOrThrow({ where: { id: context.actor.userId } });
        await expect(getResponseLink(apiKeyActorFor(admin), token)).rejects.toMatchObject({ status: 403, code: "SESSION_REQUIRED" });
        await expect(confirmResponseLink(apiKeyActorFor(admin), token, {})).rejects.toMatchObject({ status: 403 });
    });
});

describe("Answering from a Response link", () => {
    it("confirms and declines through the app's rules, and replays an answer without effect", async () => {
        const { token, assignmentId, context } = await mariaWithLink();
        expect((await confirmResponseLink(null, token, {})).assignment).toMatchObject({ status: "confirmed", canConfirm: false });
        expect((await confirmResponseLink(null, token, {})).assignment?.status).toBe("confirmed");
        expect(await answers(assignmentId)).toBe(1);
        const confirmation = await db.auditLog.findFirst({
            where: { entityId: assignmentId, action: "assignment.confirm" },
            select: { userId: true, metadata: true },
        });
        expect(confirmation).toMatchObject({
            userId: null,
            metadata: { via: "responseLink", previousStatus: "pending" },
        });

        const declined = await declineResponseLink(null, token, {});
        expect(declined.assignment).toMatchObject({ status: "declined", canConfirm: false, canDecline: false });
        expect((await declineResponseLink(null, token, {})).assignment?.status).toBe("declined");
        await expect(confirmResponseLink(null, token, {})).rejects.toMatchObject({ status: 409, code: "SCHEDULE_ASSIGNMENT_DECLINED" });

        // The decline reaches the Church administrators (the Ministry has no leader)
        at("2028-10-15T12:30:00Z");
        await dispatchAndDeliver();
        const admin = await db.user.findUniqueOrThrow({ where: { id: context.actor.userId }, select: { email: true } });
        expect(sent.map(({ to }) => to)).toEqual([admin.email]);
        expect(sent[0]!.text).toContain("Recusada por Maria");
    });

    it("shows the current Assignment for a link from an outdated publication and asks again", async () => {
        const { token, context, service } = await mariaWithLink();
        at("2028-10-15T13:00:00Z");
        await updateService(context, service.id, { startTime: "18:00", endTime: "19:30" });
        const view = await getResponseLink(null, token);
        expect(view.assignment).toMatchObject({ outdated: true, startsAt: new Date("2028-11-04T21:00:00Z"), canConfirm: true });
        await expect(confirmResponseLink(null, token, {})).rejects.toMatchObject({ status: 409, code: "SCHEDULE_PUBLICATION_CHANGED" });
        const answered = await confirmResponseLink(null, token, { publishedAt: view.assignment!.publishedAt.toISOString() });
        expect(answered.assignment).toMatchObject({ status: "confirmed" });
    });

    it("answers after the confirmation deadline until the Service ends", async () => {
        const { token } = await mariaWithLink({ deadlineDays: 2 });
        at("2028-11-03T12:00:00Z");
        expect((await getResponseLink(null, token)).assignment).toMatchObject({ confirmationDeadline: "2028-11-02", overdue: true });
        expect((await confirmResponseLink(null, token, {})).assignment).toMatchObject({ status: "confirmed", overdue: false });

        at("2028-11-04T13:30:00Z");
        expect(await getResponseLink(null, token)).toMatchObject({ state: "noLongerApplies", assignment: null });
        await expect(declineResponseLink(null, token, {})).rejects.toMatchObject({ status: 409, code: "RESPONSE_LINK_NO_LONGER_APPLIES" });
    });

    it("holds answers while the Service's hours are under review", async () => {
        const setup = await mariaWithLink();
        await updateChurch(setup.context.actor, setup.church.id, { timeZone: "America/New_York" });
        // A Service planned after the change, so it takes the new zone
        const context = await resolveChurchContext(setup.context.actor, { id: setup.church.id });
        const service = await serviceFor(context, [setup.music.id], "2028-11-04", "Night watch");
        const key = { serviceId: service.id, ministryId: setup.music.id };
        await addAssignment(context, key, { personId: setup.maria.person.id, positionId: implicitPositionId(setup.music.id) });
        await publishSchedule(context, key);
        at("2028-10-15T12:30:00Z");
        await dispatchAndDeliver();
        const [token] = tokensIn(sent[0]!.text);
        await updateService(context, service.id, { localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" });

        expect((await getResponseLink(null, token!)).assignment).toMatchObject({
            canConfirm: false,
            canDecline: false,
            unavailable: "SCHEDULE_SERVICE_TIME_PENDING",
        });
        await expect(confirmResponseLink(null, token!, {})).rejects.toMatchObject({ status: 409, code: "SCHEDULE_SERVICE_TIME_PENDING" });
        await resolveServiceTime(context, service.id, { start: { kind: "offset", offset: "-04:00" } });
        expect((await getResponseLink(null, token!)).assignment).toMatchObject({ canConfirm: true, outdated: true });
    });

    it("says it no longer applies once the Assignment, the Link, the Service or the Schedule is gone", async () => {
        const removed = await mariaWithLink();
        await removeAssignment(removed.context, removed.key, removed.assignmentId);
        expect(await getResponseLink(null, removed.token)).toMatchObject({ state: "noLongerApplies", assignment: null });
        await expect(confirmResponseLink(null, removed.token, {})).rejects.toMatchObject({ status: 409 });

        const unlinked = await mariaWithLink();
        await deactivateLink(unlinked.maria.link);
        expect((await getResponseLink(null, unlinked.token)).state).toBe("noLongerApplies");

        const cancelled = await mariaWithLink();
        await changeServiceStatus(cancelled.context, cancelled.service.id, "cancel");
        expect((await getResponseLink(null, cancelled.token)).state).toBe("noLongerApplies");

        const withoutSchedule = await mariaWithLink();
        await removeSchedule(withoutSchedule.context, withoutSchedule.key);
        expect((await getResponseLink(null, withoutSchedule.token)).state).toBe("noLongerApplies");
    });

    it("works for a Person with a login without signing in, in their language", async () => {
        const { church, context, music } = await churchWithTwoMinistries();
        const lucas = await loginIn(church, "Lucas", "lucas@example.com");
        await updatePreferences(lucas.actor, { locale: "es-419" });
        const service = await serviceFor(context, [music.id], "2028-11-04");
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: lucas.person.id, positionId: implicitPositionId(music.id) });
        await publishSchedule(context, key);
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        const [token] = tokensIn(sent[0]!.text);
        expect((await getResponseLink(null, token!)).language).toBe("es-419");
        expect((await declineResponseLink(null, token!, {})).assignment?.status).toBe("declined");
    });
});

describe("Expiring Response links", () => {
    it("erases a link 30 days after its Service ends, and follows a Service rescheduled later", async () => {
        const ended = await mariaWithLink();
        const moved = await mariaWithLink();
        at("2028-10-20T12:00:00Z");
        await updateService(moved.context, moved.service.id, { localDate: "2028-12-30" });

        at("2028-12-03T12:00:00Z");
        expect(await expireResponseLinks()).toBe(0);
        at("2028-12-05T12:00:00Z");
        // 30 days after 2028-11-04: the first link goes; the second follows its Service to 2028-12-30
        expect(await expireResponseLinks()).toBe(1);
        await expect(getResponseLink(null, ended.token)).rejects.toMatchObject({ status: 404 });
        expect((await getResponseLink(null, moved.token)).assignment?.localDate).toBe("2028-12-30");

        at("2029-01-30T12:00:00Z");
        expect(await expireResponseLinks()).toBe(1);
        await expect(getResponseLink(null, moved.token)).rejects.toMatchObject({ status: 404 });
    });
});
