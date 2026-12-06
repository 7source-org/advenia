import { afterEach, describe, expect, it, vi } from "vitest";
import { exportAccountData, deleteAccount } from "@/features/account/service";
import { deleteChurch, resolveChurchContext, updateChurch } from "@/features/churches/service";
import { acceptInvitation, registerPerson, sendInvitation, updatePerson } from "@/features/persons/service";
import { createUnavailabilitySchema } from "@/features/unavailability/schemas";
import {
    createChurchUnavailability,
    createMyUnavailability,
    listChurchUnavailabilities,
    listMyUnavailabilities,
} from "@/features/unavailability/service";
import { db } from "@/lib/db";
import { queuedEmails } from "@/test/db/emails";
import { administeredChurch, instanceAdministrator, linkLogin, personWithoutLogin, regularLogin } from "@/test/db/factories";
import {
    confirmRetentionWarning,
    exportOwnChurchData,
    exportPersonData,
    getManagedData,
    giveConsent,
    leaveChurch,
    publishNotice,
    removeManagedData,
    removePerson,
    runRetention,
} from "./service";

// Unavailability and privacy: removal erases what the Church recorded, the login's deletion everything of the
// Person; merges keep the Church's ones the Church's; exports carry them by owner.

const t = ((key: string) => key) as never;
const input = (value: Record<string, unknown>) => createUnavailabilitySchema(t).parse(value);
const page = { page: 1, pageSize: 20 };

afterEach(() => vi.useRealTimers());

const remaining = async (ids: readonly string[]) =>
    (await db.unavailability.findMany({ where: { id: { in: [...ids] } }, select: { id: true } })).map(({ id }) => id).sort();

/** Two Churches, each administered, and Lee: a login linked to both, with an own Unavailability and one per Church. */
async function leeInTwoChurches() {
    const home = await administeredChurch({ name: "Home Church" });
    const away = await administeredChurch({ name: "Away Church" });
    const lee = await regularLogin({ name: "Lee Login" });
    await linkLogin(lee.login, home.church);
    await linkLogin(lee.login, away.church);
    const own = await createMyUnavailability(lee.actor, input({ kind: "weekly", weekday: 3, reason: "Night shift" }));
    const fromHome = await createChurchUnavailability(
        home.context,
        lee.login.personId,
        input({ kind: "dates", startDate: "2099-03-01", endDate: "2099-03-05", reason: "Home trip" }),
    );
    const fromAway = await createChurchUnavailability(
        away.context,
        lee.login.personId,
        input({ kind: "dates", startDate: "2099-04-01", startTime: "09:00", endTime: "12:00", reason: "Away clinic" }),
    );
    return { home, away, lee, own, fromHome, fromAway };
}

describe("removal", () => {
    it("by an administrator erases what that Church recorded; the person's own and the other Church's keep holding", async () => {
        const { home, lee, own, fromHome, fromAway } = await leeInTwoChurches();
        await removePerson(home.context, lee.login.personId, { confirmation: "Lee Login" });
        expect(await remaining([own.id, fromHome.id, fromAway.id])).toEqual([own.id, fromAway.id].sort());
        const mine = await listMyUnavailabilities(lee.actor, page);
        expect(mine.data.map(({ id }) => id).sort()).toEqual([own.id, fromAway.id].sort());
    });

    it("by the person leaving erases what that Church recorded and nothing else", async () => {
        const { away, lee, own, fromHome, fromAway } = await leeInTwoChurches();
        await leaveChurch(lee.actor, away.church.id, { confirmation: away.church.name });
        expect(await remaining([own.id, fromHome.id, fromAway.id])).toEqual([own.id, fromHome.id].sort());
    });

    it('by the Guardian\'s "Remove my data" erases what the Church recorded for the minor', async () => {
        const { church, context } = await administeredChurch({ defaultLanguage: "en" });
        await updateChurch(context.actor, church.id, { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } });
        await publishNotice(context, {});
        const minor = await registerPerson(context, {
            name: "Mina Minor",
            email: "mina@example.com",
            birthDate: "2016-02-10",
            guardian: { name: "Guardian", email: "guardian@example.com" },
        });
        const request = (await queuedEmails()).find((job) => job.template === "consent-request")!;
        const { manageToken } = await giveConsent(null, request.props.url.split("/").at(-1)!, {
            language: "en",
            version: 1,
            guardianConfirmed: true,
        });
        const recorded = await createChurchUnavailability(context, minor.id, input({ kind: "weekly", weekday: 6, reason: "Exams" }));
        expect((await getManagedData(null, manageToken!)).unavailabilities).toEqual([
            expect.objectContaining({ id: recorded.id, reason: "Exams" }),
        ]);
        await removeManagedData(null, manageToken!, { confirmation: church.name });
        expect(await remaining([recorded.id])).toEqual([]);
    });

    it("by retention erases what the Church recorded on the inactive Link", async () => {
        const { church, context } = await administeredChurch();
        const { person, link } = await personWithoutLogin(church, { phone: "+5511987654321" });
        const recorded = await createChurchUnavailability(context, person.id, input({ kind: "weekly", weekday: 1 }));
        const deactivatedAt = new Date(Date.now() - 4 * 365 * 24 * 60 * 60 * 1000);
        await db.link.update({ where: { id: link.id }, data: { active: false, deactivatedAt, deactivationCause: "administrator" } });
        const acknowledge = async () => {
            for (const job of await queuedEmails()) {
                if (job.template === "retention-warning") await confirmRetentionWarning(job.props.warning);
            }
        };
        await runRetention();
        await acknowledge();
        // Kept while the Link waits out its notice
        expect(await remaining([recorded.id])).toEqual([recorded.id]);
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(Date.now() + 31 * 24 * 60 * 60 * 1000));
        await runRetention();
        expect(await remaining([recorded.id])).toEqual([]);
    });

    it("by deleting the login erases every Unavailability of the Person, the Churches' included", async () => {
        const { lee, own, fromHome, fromAway } = await leeInTwoChurches();
        await deleteAccount(lee.actor, { confirmEmail: lee.login.email });
        expect(await remaining([own.id, fromHome.id, fromAway.id])).toEqual([]);
    });

    it("by deleting a Church erases its ones with its Links; the person's own and the other Church's stay", async () => {
        const { home, lee, own, fromHome, fromAway } = await leeInTwoChurches();
        const instance = await instanceAdministrator();
        await deleteChurch(instance.actor, home.church.id, { name: "Home Church" });
        expect(await remaining([own.id, fromHome.id, fromAway.id])).toEqual([own.id, fromAway.id].sort());
        expect((await listMyUnavailabilities(lee.actor, page)).data.map(({ id }) => id).sort()).toEqual([own.id, fromAway.id].sort());
    });
});

describe("gaining a login", () => {
    async function invitedWithUnavailability(email: string) {
        const { church, context } = await administeredChurch({ defaultLanguage: "en" });
        const registered = await registerPerson(context, { name: "Before the login", email });
        const recorded = await createChurchUnavailability(context, registered.id, input({ kind: "weekly", weekday: 2, reason: "Choir" }));
        await sendInvitation(context, registered.id, {});
        const invitation = (await queuedEmails()).findLast((job) => job.template === "church-invite")!;
        return { church, context, registered, recorded, token: invitation.props.url.split("/").at(-1)! as string };
    }

    it("keeps the Church's ones the Church's when the Invitation makes a new login", async () => {
        const { context, registered, recorded, token } = await invitedWithUnavailability("new-login@example.com");
        const accepted = await acceptInvitation(null, token, { password: "a-long-password" });
        expect(accepted.personId).toBe(registered.id);
        const [listed] = (await listChurchUnavailabilities(context, registered.id, page)).data;
        expect(listed).toMatchObject({ id: recorded.id, scope: "church", editable: true, reason: "Choir" });
    });

    it("moves the Church's ones to the surviving Link when the Invitation merges into an existing login, still the Church's", async () => {
        const login = await regularLogin({ name: "Existing Login" });
        const { context, recorded, token } = await invitedWithUnavailability(login.login.email);
        await acceptInvitation(login.actor, token, {});
        const survivor = await db.link.findFirstOrThrow({ where: { personId: login.login.personId, churchId: context.church.id } });
        expect(await db.unavailability.findUniqueOrThrow({ where: { id: recorded.id } })).toMatchObject({
            linkId: survivor.id,
            personId: null,
        });
        expect((await listChurchUnavailabilities(context, login.login.personId, page)).data).toEqual([
            expect.objectContaining({ id: recorded.id, scope: "church", editable: true }),
        ]);
        expect((await listMyUnavailabilities(login.actor, page)).data).toEqual([
            expect.objectContaining({ id: recorded.id, church: { id: context.church.id, name: context.church.name } }),
        ]);
    });
});

describe("exports", () => {
    const record = (id: string, fields: Record<string, unknown>) =>
        expect.objectContaining({ id, ...fields, createdAt: expect.any(Date), updatedAt: expect.any(Date) });

    it("give the administrator what the Church recorded, with reasons, and leave the person's own out", async () => {
        const { home, lee, fromHome, fromAway } = await leeInTwoChurches();
        const data = await exportPersonData(home.context, lee.login.personId);
        expect(data.unavailabilities).toEqual([
            record(fromHome.id, {
                kind: "dates",
                startDate: "2099-03-01",
                endDate: "2099-03-05",
                weekday: null,
                startTime: null,
                endTime: null,
                reason: "Home trip",
            }),
        ]);
        expect(JSON.stringify(data)).not.toMatch(/Night shift|Away clinic/);
        expect(data.unavailabilities[0]).not.toHaveProperty("scope");
        expect(fromAway.id).not.toBe(fromHome.id);
    });

    it("keep an inactive Link's ones in the administrator's export", async () => {
        const { home, lee, fromHome } = await leeInTwoChurches();
        await updatePerson(home.context, lee.login.personId, { active: false });
        expect((await exportPersonData(home.context, lee.login.personId)).unavailabilities).toEqual([
            expect.objectContaining({ id: fromHome.id }),
        ]);
    });

    it("give the person their own once at the Person level and each Church's in that Church's block", async () => {
        const { home, away, lee, own, fromHome, fromAway } = await leeInTwoChurches();
        const data = await exportAccountData(lee.actor);
        expect(data.unavailabilities).toEqual([
            record(own.id, { kind: "weekly", weekday: 3, endDate: null, startTime: null, endTime: null, reason: "Night shift" }),
        ]);
        const blocks = new Map(data.links.map((block) => [block.church.id, block.unavailabilities]));
        expect(blocks.get(home.church.id)).toEqual([record(fromHome.id, { reason: "Home trip" })]);
        expect(blocks.get(away.church.id)).toEqual([
            record(fromAway.id, { startDate: "2099-04-01", endDate: null, startTime: "09:00", endTime: "12:00", reason: "Away clinic" }),
        ]);
        expect(JSON.stringify(data.links)).not.toContain("Night shift");
        // The Church blocks on their own (my Churches' "what the Church holds") match the account export's
        expect((await exportOwnChurchData(lee.actor)).map(({ unavailabilities }) => unavailabilities.length)).toEqual([1, 1]);
    });

    it("give a login without any an empty list, and a Church block without any an empty list", async () => {
        const { church, context } = await administeredChurch();
        const pat = await regularLogin({ name: "Pat Plain" });
        await linkLogin(pat.login, church);
        expect((await exportAccountData(pat.actor)).unavailabilities).toEqual([]);
        expect((await exportPersonData(context, pat.login.personId)).unavailabilities).toEqual([]);
        const resolved = await resolveChurchContext(pat.actor, { id: church.id });
        expect(resolved.church.id).toBe(church.id);
    });
});
