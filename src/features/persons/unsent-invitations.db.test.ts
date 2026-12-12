import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { listChurchesQuery } from "@/features/churches/schemas";
import { type ChurchContext, listChurches, resolveChurchContext, updateChurch } from "@/features/churches/service";
import { exportPersonData } from "@/features/privacy/service";
import { db } from "@/lib/db";
import { getFile } from "@/lib/storage";
import { exportFile, fullChurch, imported, movedChurch, refusal } from "@test/db/church-transfer";
import { queuedEmails } from "@test/db/emails";
import {
    actorFor,
    administeredChurch,
    apiKeyActorFor,
    createChurchRow,
    createLogin,
    deactivateChurchRow,
    instanceAdministrator,
    linkLogin,
    ministryRow,
    personWithoutLogin,
    personsWithoutLogin,
    queuedJobs,
} from "@test/db/factories";
import { listPersonsQuery, personCountsQuery } from "./schemas";
import { acceptInvitation, cancelInvitation, countPersons, getPerson, listPersons, sendInvitation, updatePerson } from "./service";
import { countUnsentInvitations, runUnsentInvitations, sendUnsentInvitations } from "./unsent-invitations";

vi.mock("@/lib/storage", async () => import("@test/helpers/memory-storage"));

beforeEach(() => {
    vi.useRealTimers();
});
afterEach(() => {
    vi.useRealTimers();
});

const invitesTo = async () => (await queuedEmails()).filter(({ template }) => template === "church-invite").map(({ to }) => to);
/** The token of the last Invitation e-mailed to an address. */
async function tokenFor(email: string) {
    const sent = (await queuedEmails()).findLast((job) => job.template === "church-invite" && job.to === email);
    if (sent?.template !== "church-invite") throw new Error(`No Invitation was sent to ${email}`);
    return sent.props.url.split("/").at(-1)!;
}

/** Runs every bulk send queued, page after page, as the worker does. */
async function runQueuedSends() {
    for (let ran = 0; ; ran += 1) {
        const job = (await queuedJobs("persons.unsent-invitations"))[ran];
        if (!job) return ran;
        await runUnsentInvitations(job);
    }
}

const inviteeNamed = (churchId: string, name: string) =>
    db.person.findFirstOrThrow({ where: { name, links: { some: { churchId } } }, select: { id: true, email: true } });

/** A Church with a Church administrator (Ana), two logins (Bia and Caio), a pending Invitation (Davi) and Eva, with neither. */
async function sourceChurch() {
    const { church, context } = await administeredChurch({ name: "Central" });
    const { actor } = context;
    await db.user.update({ where: { id: actor.userId }, data: { name: "Ana", email: "ana@example.com" } });
    for (const [name, email] of [
        ["Bia", "bia@example.com"],
        ["Caio", "caio@example.com"],
    ] as const)
        await linkLogin(await createLogin({ name, email }), church);
    const davi = await personWithoutLogin(church, { name: "Davi", email: "davi@example.com" });
    await sendInvitation(context, davi.person.id, {});
    await personWithoutLogin(church, { name: "Eva", email: "eva@example.com" });
    return { church, context };
}

/** The source Church moved here and, once activated, the context of an administrator of its own. */
async function activatedChurch(source?: ChurchContext) {
    const moved = await movedChurch(source ?? (await sourceChurch()).context);
    await updateChurch(moved.instance.actor, moved.churchId, { active: true });
    const login = await createLogin({ name: "Rita", email: "rita@example.com" });
    await linkLogin(login, { id: moved.churchId }, { churchAdministrator: true });
    return { ...moved, login, context: await resolveChurchContext(actorFor(login), { id: moved.churchId }) };
}

describe("who had access before the import", () => {
    it("has an Invitation not sent yet, as Church administrator for those who were", async () => {
        const f = await fullChurch();
        await db.user.update({ where: { id: f.context.actor.userId }, data: { name: "Ana" } });
        const declined = await personWithoutLogin(f.church, { name: "Recusou", email: "recusou@example.com" });
        await sendInvitation(f.context, declined.person.id, {});
        await db.invitation.update({ where: { personId: declined.person.id }, data: { declinedAt: new Date() } });
        const { churchId } = await movedChurch(f.context);

        const rows = await db.invitation.findMany({ where: { churchId }, include: { person: true, inviter: true } });
        const invitations = rows.map(({ person, inviter, asChurchAdministrator, tokenHash, sentAt, expiresAt }) => ({
            ...{ name: person.name, inviter: inviter?.name ?? null, asChurchAdministrator, tokenHash, sentAt, expiresAt },
        }));
        const unsent = { tokenHash: null, sentAt: null, expiresAt: null };
        expect(invitations.toSorted((a, b) => a.name!.localeCompare(b.name!))).toEqual([
            { name: "Ana", inviter: null, asChurchAdministrator: true, ...unsent },
            { name: "Ivo Convidado", inviter: "Ana", asChurchAdministrator: true, ...unsent },
            { name: "Otávio Login", inviter: null, asChurchAdministrator: false, ...unsent },
        ]);
        expect(await db.link.count({ where: { churchId, churchAdministrator: true } })).toBe(0);
    });

    it("is read as pending, without dates, in the list, its filter and the person's data", async () => {
        const { context, churchId } = await activatedChurch();
        const bia = await inviteeNamed(churchId, "Bia");
        const unsent = { state: "pending", sentAt: null, expiresAt: null, asChurchAdministrator: false };

        expect((await getPerson(context, bia.id)).invitation).toEqual(unsent);
        const { data } = await listPersons(context, listPersonsQuery.parse({ filter: "invitation" }));
        expect(data.map(({ name }) => name)).toEqual(["Ana", "Bia", "Caio", "Davi"]);
        expect((await countPersons(context, personCountsQuery.parse({}))).invitation).toBe(4);
        expect((await exportPersonData(context, bia.id)).invitation).toEqual(unsent);
    });

    it("may be invited one by one, or have the Invitation cancelled, as anyone", async () => {
        const { context, churchId } = await activatedChurch();
        const [bia, caio] = [await inviteeNamed(churchId, "Bia"), await inviteeNamed(churchId, "Caio")];

        await sendInvitation(context, bia.id, {});
        await cancelInvitation(context, caio.id);

        expect((await getPerson(context, bia.id)).invitation).toMatchObject({ state: "pending", sentAt: expect.any(Date) });
        expect((await getPerson(context, caio.id)).invitation).toBeNull();
        // The first one sent is no resend
        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: bia.id, action: "person.invite" }));
        expect(data).toMatchObject([{ metadata: { resend: false } }]);
        expect(await countUnsentInvitations(context)).toEqual({ count: 1 });
    });

    it("keeps the Invitation when the e-mail is corrected before it is sent, and loses it without one", async () => {
        const { context, churchId } = await activatedChurch();
        const [bia, caio] = [await inviteeNamed(churchId, "Bia"), await inviteeNamed(churchId, "Caio")];

        await updatePerson(context, bia.id, { email: "beatriz@example.com" });
        await updatePerson(context, caio.id, { phone: "+5511988887777", email: null });

        expect((await getPerson(context, bia.id)).invitation).toMatchObject({ state: "pending", sentAt: null });
        expect((await getPerson(context, caio.id)).invitation).toBeNull();
    });

    it("is asked to sign in when their e-mail has a login here, which the Church's Person then joins", async () => {
        const { context, churchId } = await activatedChurch();
        const bia = await inviteeNamed(churchId, "Bia");
        await sendUnsentInvitations(context);
        await runQueuedSends();
        const token = await tokenFor("bia@example.com");
        const login = await db.user.findUniqueOrThrow({ where: { email: "bia@example.com" } });
        const own = await db.person.findUniqueOrThrow({ where: { userId: login.id } });

        expect(await refusal(acceptInvitation(null, token, { password: "a new password" }))).toBe("403 INVITATION_SIGN_IN_REQUIRED");
        await acceptInvitation(actorFor(login), token, {});

        expect(await db.person.findUnique({ where: { id: bia.id } })).toBeNull();
        const links = await db.link.findMany({ where: { personId: own.id }, select: { churchId: true } });
        expect(links.map((link) => link.churchId)).toContain(churchId);
    });

    it("has the photo kept from the source as the picture of the login made on accepting", async () => {
        const f = await fullChurch();
        const { context, churchId } = await activatedChurch(f.context);
        // As on another Instance, where no login has this e-mail
        await db.user.update({ where: { id: f.login.id }, data: { email: "otavio@elsewhere.example.com" } });
        const otavio = await db.person.findFirstOrThrow({ where: { name: "Otávio Login", links: { some: { churchId } } } });
        const photo = await getFile(otavio.photoKey!);
        const before = await new Response(photo!.body).bytes();
        await sendUnsentInvitations(context);
        await runQueuedSends();

        await acceptInvitation(null, await tokenFor("otavio@example.com"), { password: "a new password" });

        const login = await db.user.findUniqueOrThrow({ where: { email: "otavio@example.com" } });
        expect(login.image).toContain(`/${login.id}/avatar`);
        const avatar = await getFile(`avatars/${login.id}`);
        expect(await new Response(avatar!.body).bytes()).toEqual(before);
        expect(await db.person.findUniqueOrThrow({ where: { id: otavio.id } })).toMatchObject({ userId: login.id, photoKey: null });
        expect(await getFile(otavio.photoKey!)).toBeNull();
    });
});

describe("activating an imported Church", () => {
    it("invites those who were its Church administrators, and no one else", async () => {
        const { instance, churchId } = await movedChurch((await sourceChurch()).context);
        const before = await invitesTo();

        await updateChurch(instance.actor, churchId, { active: true });

        expect((await invitesTo()).slice(before.length)).toEqual(["ana@example.com"]);
        const email = (await queuedEmails()).at(-1);
        expect(email).toMatchObject({ template: "church-invite", props: { name: "Ana", church: "Central", inviter: "Ines Instância" } });
        expect(await queuedJobs("persons.unsent-invitations")).toEqual([]);
        const unsent = await db.invitation.findMany({ where: { churchId, sentAt: null }, select: { person: { select: { name: true } } } });
        expect(unsent.map(({ person }) => person.name).toSorted()).toEqual(["Bia", "Caio", "Davi"]);
        const [church] = (await listChurches(instance.actor, listChurchesQuery.parse({ search: "moved" }))).data;
        expect(church).toMatchObject({ active: true, importedAt: expect.any(Date), importActivatedAt: expect.any(Date) });
    });

    it("gives the Church its administrator once the Invitation is accepted", async () => {
        const { instance, churchId } = await movedChurch((await sourceChurch()).context);
        await updateChurch(instance.actor, churchId, { active: true });
        const ana = await db.user.findUniqueOrThrow({ where: { email: "ana@example.com" } });

        await acceptInvitation(actorFor(ana), await tokenFor("ana@example.com"), {});

        const context = await resolveChurchContext(actorFor(ana), { id: churchId });
        expect(await countUnsentInvitations(context)).toEqual({ count: 3 });
    });

    it("invites only the first time, and never who can't accept", async () => {
        const { instance, churchId } = await movedChurch((await sourceChurch()).context);
        const before = await invitesTo();
        const ana = await inviteeNamed(churchId, "Ana");
        await db.link.updateMany({
            where: { personId: ana.id },
            data: { active: false, deactivatedAt: new Date(), deactivationCause: "administrator" },
        });

        await updateChurch(instance.actor, churchId, { active: true });
        await db.link.updateMany({ where: { personId: ana.id }, data: { active: true, deactivatedAt: null, deactivationCause: null } });
        await updateChurch(instance.actor, churchId, { active: false });
        await updateChurch(instance.actor, churchId, { active: true });

        expect(await invitesTo()).toEqual(before);
        expect(await db.invitation.count({ where: { personId: ana.id, sentAt: null } })).toBe(1);
    });

    it("invites nobody, and records nothing, for a Church created here", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurchRow({ slug: "created-here" });
        await updateChurch(actor, church.id, { active: false });
        await updateChurch(actor, church.id, { active: true });
        expect(await invitesTo()).toEqual([]);
        expect(await db.church.findUniqueOrThrow({ where: { id: church.id } })).toMatchObject({
            importedAt: null,
            importActivatedAt: null,
        });
    });
});

describe("inviting everyone who had a Login", () => {
    it("sends every Invitation not sent yet, once, in the background", async () => {
        const { context, login } = await activatedChurch();
        const before = await invitesTo();

        expect(await sendUnsentInvitations(context)).toEqual({ count: 3 });
        expect(await invitesTo()).toEqual(before);
        const [job] = await queuedJobs("persons.unsent-invitations");
        expect(job).toEqual({ churchId: context.church.id, userId: login.id });
        await runUnsentInvitations(job!);

        const sent = (await invitesTo()).slice(before.length);
        expect(sent.toSorted()).toEqual(["bia@example.com", "caio@example.com", "davi@example.com"]);
        expect(await countUnsentInvitations(context)).toEqual({ count: 0 });
        const bia = await getPerson(context, (await inviteeNamed(context.church.id, "Bia")).id);
        const { sentAt, expiresAt } = bia.invitation!;
        expect(expiresAt!.getTime() - sentAt!.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "person.invite-unsent" }));
        expect(data).toMatchObject([{ user: { id: login.id }, metadata: { count: 3 } }]);

        // The job run again sends nothing twice
        await runUnsentInvitations(job!);
        expect((await invitesTo()).slice(before.length)).toEqual(sent);
    });

    it("is once an hour for each Church, whoever asks, and free when there is no one to invite", async () => {
        const { context, churchId } = await activatedChurch();
        await sendUnsentInvitations(context);
        const colleague = await createLogin();
        await linkLogin(colleague, { id: churchId }, { churchAdministrator: true });
        const theirs = await resolveChurchContext(actorFor(colleague), { id: churchId });
        expect(await refusal(sendUnsentInvitations(theirs))).toBe("429 TOO_MANY_REQUESTS");

        await runQueuedSends();
        expect(await sendUnsentInvitations(theirs)).toEqual({ count: 0 });
        expect(await queuedJobs("persons.unsent-invitations")).toHaveLength(1);
    });

    it("goes past the Invitations each inviter may send, a page at a time", async () => {
        const { church, context: source } = await administeredChurch();
        await personsWithoutLogin(
            church,
            Array.from({ length: 120 }, (_, n) => ({ name: `Pessoa ${n}`, email: `pessoa-${n}@example.com` })),
        );
        const { churchId, instance } = await movedChurch(source);
        await updateChurch(instance.actor, churchId, { active: true });
        const people = await db.person.findMany({ where: { links: { some: { churchId } }, name: { startsWith: "Pessoa" } } });
        await db.invitation.createMany({ data: people.map(({ id }) => ({ personId: id, churchId })) });
        const login = await createLogin();
        await linkLogin(login, { id: churchId }, { churchAdministrator: true });
        const context = await resolveChurchContext(actorFor(login), { id: churchId });
        const before = await invitesTo();

        expect(await sendUnsentInvitations(context)).toEqual({ count: 120 });
        expect(await runQueuedSends()).toBe(2);

        const sent = (await invitesTo()).slice(before.length);
        expect(new Set(sent).size).toBe(120);
        expect(sent).toHaveLength(120);
        // Their own Invitations still go
        const one = await personWithoutLogin({ id: churchId }, { name: "Nova", email: "nova@example.com" });
        await expect(sendInvitation(context, one.person.id, {})).resolves.toMatchObject({ state: "pending" });
    });

    it("leaves out who is inactive, and sends to no one once the Church is deactivated or the asker is no administrator", async () => {
        const { context, churchId, login } = await activatedChurch();
        const caio = await inviteeNamed(churchId, "Caio");
        await db.link.updateMany({
            where: { personId: caio.id },
            data: { active: false, deactivatedAt: new Date(), deactivationCause: "administrator" },
        });
        const before = await invitesTo();
        expect(await sendUnsentInvitations(context)).toEqual({ count: 2 });

        await deactivateChurchRow({ id: churchId });
        await runQueuedSends();
        await db.church.update({ where: { id: churchId }, data: { active: true } });
        await db.link.updateMany({ where: { churchId, person: { userId: login.id } }, data: { churchAdministrator: false } });
        await runQueuedSends();
        expect(await invitesTo()).toEqual(before);

        await db.link.updateMany({ where: { churchId, person: { userId: login.id } }, data: { churchAdministrator: true } });
        await runQueuedSends();
        expect((await invitesTo()).slice(before.length).toSorted()).toEqual(["bia@example.com", "davi@example.com"]);
    });

    it("is the Church administrators' alone, from a session", async () => {
        const { context, instance, churchId, login } = await activatedChurch();
        const leader = await createLogin();
        const link = await linkLogin(leader, { id: churchId });
        const ministry = await ministryRow({ id: churchId }, "Sound");
        await db.ministryLeader.create({ data: { ministryId: ministry.id, linkId: link.id } });

        for (const run of [sendUnsentInvitations, countUnsentInvitations]) {
            for (const actor of [instance.actor, actorFor(leader)])
                expect(await refusal(run(await resolveChurchContext(actor, { id: churchId })))).toBe("403 FORBIDDEN");
            const key = await resolveChurchContext(apiKeyActorFor(login), { id: churchId });
            expect(await refusal(run(key))).toBe("403 SESSION_REQUIRED");
        }
        expect(await countUnsentInvitations(context)).toEqual({ count: 3 });
    });

    it("isn't offered to a Church with no one left to invite", async () => {
        const { context } = await administeredChurch();
        expect(await countUnsentInvitations(context)).toEqual({ count: 0 });
        expect(await sendUnsentInvitations(context)).toEqual({ count: 0 });
        expect(await queuedJobs("persons.unsent-invitations")).toEqual([]);
    });
});

it("an export of a Church whose Invitations were never sent takes them along", async () => {
    const { context, instance } = await activatedChurch();
    const { churchId } = await imported(instance.actor, await exportFile(context), "moved-again");
    const rows = await db.invitation.findMany({ where: { churchId: churchId! }, include: { person: true } });
    expect(rows.map(({ person, sentAt }) => [person.name, sentAt]).toSorted()).toEqual([
        ["Ana", null],
        ["Bia", null],
        ["Caio", null],
        ["Davi", null],
        ["Rita", null],
    ]);
});
