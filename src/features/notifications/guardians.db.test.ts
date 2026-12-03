import { describe, expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { nameMinistryLeader } from "@/features/ministries/service";
import { updatePerson } from "@/features/persons/service";
import { giveConsent, giveOwnConsent, refuseConsent, revokeConsent } from "@/features/privacy/service";
import { confirmResponseLink } from "@/features/response-links/service";
import { addAssignment, publishSchedule, removeAssignment, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus } from "@/features/services/service";
import { db } from "@/lib/db";
import { personWithoutLogin } from "@/test/db/factories";
import {
    type NotificationChurch,
    at,
    captureEmails,
    churchWithTwoMinistries,
    dispatchAndDeliver,
    loginIn,
    serviceFor,
} from "@/test/db/notifications";

const { sent } = captureEmails();

const to = (address: string) => sent.filter((email) => email.to === address);
/** The Response link tokens in an e-mail, in the order of its Assignments. */
const tokensIn = (text: string) => [...text.matchAll(/\/respond\/([\w.-]+)/g)].map(([, token]) => token!);
/** The Consent link token in a Consent request e-mail. */
const consentTokenIn = (text: string) => text.match(/\/consent\/([\w.-]+)/)![1]!;

/** A minor (writing in English) whose Link names a Guardian, with or without the Guardian's e-mail. */
async function minor(
    { church }: NotificationChurch,
    { email = "kid@example.com" as string | null, guardianEmail = "parent@example.com" as string | null } = {},
) {
    const kid = await personWithoutLogin(church, { name: "Kid", email, language: "en" });
    await db.link.update({ where: { id: kid.link.id }, data: { guardianName: "Parent", guardianEmail } });
    return kid;
}

/** Puts the Person on the Music Schedule of each date and publishes it; returns each Assignment's id and key. */
async function publishedFor(setup: NotificationChurch, personId: string, dates: string[]) {
    const { context, music } = setup;
    const placed = [];
    for (const localDate of dates) {
        const service = await serviceFor(context, [music.id], localDate);
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId, positionId: implicitPositionId(music.id) });
        const schedule = await publishSchedule(context, key);
        placed.push({ key, serviceId: service.id, assignmentId: schedule.positions[0]!.assignments[0]!.id });
    }
    return placed;
}

describe("Copies to a minor's Guardian", () => {
    it("copies the minor's Notification to the Guardian in the minor's language, whose answer is recorded as theirs", async () => {
        const setup = await churchWithTwoMinistries();
        const kid = await minor(setup);
        const [placed] = await publishedFor(setup, kid.person.id, ["2028-11-04"]);

        at("2028-10-15T12:11:00Z");
        expect((await dispatchAndDeliver()).toSorted()).toEqual(["sent", "sent"]);
        const [own] = to("kid@example.com");
        const [copy] = to("parent@example.com");
        expect(own!.subject).toBe("Central Church: your Schedule");
        // The minor writes in English: the copy too, though the Church's language is pt-BR
        expect(copy!.subject).toBe("Central Church: your Schedule");
        expect(copy!.text).toContain("Guardian of Kid");
        expect(copy!.text).toContain("Saturday, November 4");
        expect(own!.text).not.toContain("Guardian of");

        const [kidToken] = tokensIn(own!.text);
        const [parentToken] = tokensIn(copy!.text);
        expect(parentToken).toBeDefined();
        expect(parentToken).not.toBe(kidToken);
        expect(await confirmResponseLink(null, parentToken!, {})).toMatchObject({ assignment: { status: "confirmed" } });
        const answer = await db.auditLog.findFirstOrThrow({
            where: { entityId: placed!.assignmentId, action: "assignment.confirm" },
            select: { metadata: true },
        });
        expect(answer.metadata).toMatchObject({ via: "responseLink", answeredBy: "guardian" });

        // The copy never stands for the Person: it is recorded as the Guardian's
        const deliveries = await db.notificationDelivery.findMany({
            select: { address: true, recipient: true },
            orderBy: { address: "asc" },
        });
        expect(deliveries).toEqual([
            { address: "kid@example.com", recipient: "person" },
            { address: "parent@example.com", recipient: "guardian" },
        ]);
    });

    it("sends no copy when the minor's Link has no Guardian e-mail", async () => {
        const setup = await churchWithTwoMinistries();
        const kid = await minor(setup, { guardianEmail: null });
        await publishedFor(setup, kid.person.id, ["2028-11-04"]);
        at("2028-10-15T12:11:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent.map(({ to }) => to)).toEqual(["kid@example.com"]);
    });

    it("copies to the Guardian even when the minor has no e-mail of their own", async () => {
        const setup = await churchWithTwoMinistries();
        const kid = await minor(setup, { email: null });
        await publishedFor(setup, kid.person.id, ["2028-11-04"]);
        at("2028-10-15T12:11:00Z");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent.map(({ to }) => to)).toEqual(["parent@example.com"]);
    });
});

describe("Holding Notifications until Consent", () => {
    /** Ana, awaiting Consent in a Church that requires it, on two published Music Schedules; told at 12:11. */
    async function awaitingAna() {
        const setup = await churchWithTwoMinistries({ requireConsent: true });
        const ana = await personWithoutLogin(setup.church, { name: "Ana", email: "ana@example.com" });
        const placed = await publishedFor(setup, ana.person.id, ["2028-11-04", "2028-11-11"]);
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        // Only the Consent request went out
        expect(sent.map(({ subject }) => subject)).toEqual(["Central Church: seu consentimento"]);
        const token = consentTokenIn(sent[0]!.text);
        sent.length = 0;
        return { ...setup, ana, placed, token };
    }

    it("sends on Consent one Notification with the published Assignments that still apply, edits during the hold included", async () => {
        const setup = await awaitingAna();
        const { context, ana, placed, token } = setup;
        // While she decides: one Assignment removed, another added on the 18th, the windows closing unseen
        at("2028-10-15T12:20:00Z");
        await removeAssignment(context, placed[1]!.key, placed[1]!.assignmentId);
        await publishedFor(setup, ana.person.id, ["2028-11-18"]);
        at("2028-10-15T12:40:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);

        await giveConsent(null, token, { language: "pt-BR", version: 1 });
        expect((await dispatchAndDeliver()).toSorted()).toEqual(["sent", "sent"]);
        expect(sent.map(({ subject }) => subject).toSorted()).toEqual([
            "Central Church: consentimento registrado",
            "Central Church: sua escala",
        ]);
        const release = sent.find(({ subject }) => subject === "Central Church: sua escala")!;
        expect(release.text).toMatch(/4 de novembro/);
        expect(release.text).toMatch(/18 de novembro/);
        expect(release.text).not.toMatch(/11 de novembro/);
        expect(tokensIn(release.text)).toHaveLength(2);

        // Released once: nothing more later
        at("2028-10-15T13:00:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
    });

    it("discards what was held when Consent is refused", async () => {
        const { context, placed, token } = await awaitingAna();
        await removeAssignment(context, placed[1]!.key, placed[1]!.assignmentId);
        await refuseConsent(null, token, { language: "pt-BR", version: 1 });
        at("2028-10-15T13:00:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        expect(sent).toHaveLength(0);
    });

    it("drops the changes still waiting when Consent is revoked", async () => {
        const setup = await awaitingAna();
        const { context, placed, token } = setup;
        const { manageToken } = await giveConsent(null, token, { language: "pt-BR", version: 1 });
        await dispatchAndDeliver();
        sent.length = 0;
        // An edit opens a quiet window, then she revokes before it closes
        at("2028-10-15T12:30:00Z");
        await removeAssignment(context, placed[1]!.key, placed[1]!.assignmentId);
        await revokeConsent(null, manageToken!);
        at("2028-10-15T13:00:00Z");
        expect(await dispatchAndDeliver()).toEqual([]);
        expect(sent).toHaveLength(0);
    });

    it("holds a cancellation while Consent is asked again and tells it on release, to the new Guardian too", async () => {
        const setup = await awaitingAna();
        const { context, ana, placed, token } = setup;
        await giveConsent(null, token, { language: "pt-BR", version: 1 });
        await dispatchAndDeliver();
        sent.length = 0;
        // Told both Assignments; then a Guardian is named, which asks for Consent again, and a Service is cancelled
        await updatePerson(context, ana.person.id, { guardian: { name: "Parent", email: "parent@example.com" } });
        await changeServiceStatus(context, placed[0]!.serviceId, "cancel");
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent.map(({ to, subject }) => ({ to, subject }))).toEqual([
            { to: "parent@example.com", subject: "Central Church: seu consentimento" },
        ]);
        const guardianToken = consentTokenIn(sent[0]!.text);
        sent.length = 0;

        await giveConsent(null, guardianToken, { language: "pt-BR", version: 1, guardianConfirmed: true });
        await dispatchAndDeliver();
        const released = sent.filter(({ subject }) => subject === "Central Church: sua escala mudou");
        expect(released.map(({ to }) => to).toSorted()).toEqual(["ana@example.com", "parent@example.com"]);
        expect(released[0]!.text).toContain("Culto cancelado");
        expect(released[0]!.text).toMatch(/4 de novembro/);
        expect(released[0]!.text).not.toMatch(/11 de novembro/);
    });

    it("still tells a leader awaiting Consent about declines: only their own Assignments are held", async () => {
        const setup = await churchWithTwoMinistries({ requireConsent: true });
        const { church, context, music } = setup;
        const lia = await loginIn(church, "Lia Leader", "lia@example.com");
        await nameMinistryLeader(context, music.id, { personId: lia.person.id });
        const rosa = await loginIn(church, "Rosa", "rosa@example.com");
        await giveOwnConsent(rosa.actor, church.id, { language: "pt-BR", version: 1 });
        const [placed] = await publishedFor(setup, rosa.person.id, ["2028-11-04"]);
        at("2028-10-15T12:11:00Z");
        await dispatchAndDeliver();
        sent.length = 0;

        const own = await resolveChurchContext(rosa.actor, { id: church.id });
        await respondToAssignment(own, placed!.key, placed!.assignmentId, { response: "decline" });
        at("2028-10-15T12:22:00Z");
        await dispatchAndDeliver();
        expect(to("lia@example.com").map(({ subject }) => subject)).toEqual(["Central Church: an Assignment was declined"]);
    });
});
