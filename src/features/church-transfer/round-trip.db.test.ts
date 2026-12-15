import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChurchContext, resolveChurchContext, updateChurch } from "@/features/churches/service";
import {
    addMinistryPerson,
    createMinistry,
    deleteMinistry,
    listMinistries,
    listMinistryPeople,
    nameMinistryLeader,
    removeMinistryLeader,
    removeMinistryPerson,
    updateMinistryPersonPositions,
} from "@/features/ministries/service";
import { listMinistriesQuery, listMinistryPeopleQuery } from "@/features/ministries/schemas";
import { acceptInvitation, getPersonPhoto, listPersons, registerPerson } from "@/features/persons/service";
import { listPersonsQuery } from "@/features/persons/schemas";
import { runUnsentInvitations, sendUnsentInvitations } from "@/features/persons/unsent-invitations";
import { archivePosition, createPosition } from "@/features/positions/service";
import {
    exportPersonData,
    listNoticeVersions,
    publishNotice,
    refuseConsent,
    removePerson,
    revokeConsent,
} from "@/features/privacy/service";
import { listNoticeVersionsQuery } from "@/features/privacy/schemas";
import { frequencyQuery, participationQuery, schedulesQuery, swapHistoryQuery } from "@/features/reports/schemas";
import {
    assignmentHistory,
    frequencyReport,
    participationReport,
    reportMinistries,
    schedulesReport,
    swapHistoryReport,
} from "@/features/reports/service";
import { removeSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import {
    changeServiceStatus,
    createService,
    createServiceSeries,
    deleteService,
    pauseServiceSeries,
    resumeServiceSeries,
    updateService,
    updateServiceSeries,
} from "@/features/services/service";
import { acceptSwap, createSwap, refuseSwap, withdrawSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import { exportFile, fullChurch, imported, opened } from "@test/db/church-transfer";
import { queuedEmails } from "@test/db/emails";
import { actorFor, answer, instanceAdministrator, linkLogin, publishedService, queuedJobs, regularLogin } from "@test/db/factories";
import { managedPerson } from "@test/db/privacy";

// A Church moved by export and import reads the same where it arrives: everything
// here is read through the services people read it with, in the source and in its copy.

vi.mock("@/lib/storage", async () => import("@test/helpers/memory-storage"));

beforeEach(() => {
    vi.useRealTimers();
});
afterEach(() => {
    vi.useRealTimers();
});

const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/g;

/** The value with each id told by when it first appears: two Churches that read the same give the same, ids aside. */
function withoutIds(value: unknown): unknown {
    const seen = new Map<string, string>();
    const told = (id: string) => {
        if (!seen.has(id)) seen.set(id, `#${seen.size + 1}`);
        return seen.get(id)!;
    };
    return JSON.parse(JSON.stringify(value).replace(UUID, told));
}

/**
 * `fullChurch` with a history behind it: weeks in which Alice and Bob served, declined, didn't answer and traded
 * their Assignments with every outcome, rows of every kind were deleted, and Consent was given, refused, revoked and
 * left pending under several versions of the Privacy notice. It is 2028-07-10 when it ends.
 */
async function richChurch() {
    const f = await fullChurch();
    const { context, sound, church } = f;
    const general = implicitPositionId(sound.id);
    const member = async (name: string) => {
        const { login, actor } = await regularLogin({ name, email: `${name.toLowerCase()}@example.com` });
        const link = await linkLogin(login, church);
        // Who consented goes on swapping once the Church requires Consent
        await db.link.update({
            where: { id: link.id },
            data: {
                ...{ consentState: "given", consentDate: new Date(), consentVersion: 1, consentLanguage: "en" },
                ...{ consentGivenBy: "person", consentChannel: "invitation" },
            },
        });
        await addMinistryPerson(context, sound.id, { personId: login.personId });
        return { personId: login.personId, login, actor, context: await resolveChurchContext(actor, { id: church.id }) };
    };
    const [alice, bob, zeca] = [await member("Alice"), await member("Bob"), await member("Zeca")];
    type Member = typeof alice;

    const serving = async (localDate: string, ...people: Pick<Member, "personId">[]) => {
        const { service, assignmentOf } = await publishedService(context, {
            ...{ name: `Worship ${localDate}`, localDate },
            schedules: [
                {
                    ministryId: sound.id,
                    positions: [{ positionId: general, coverage: 2 }],
                    assignments: people.map(({ personId }) => ({ personId, positionId: general })),
                },
            ],
        });
        return { service, of: (person: Member) => assignmentOf(sound.id, person.personId) };
    };
    type Serving = Awaited<ReturnType<typeof serving>>;
    const swap = (from: Member, own: Serving, to: Member, theirs?: Serving) =>
        createSwap(from.context, {
            requesterAssignmentId: own.of(from).id,
            requesterSchedulePublishedAt: own.of(from).publishedAt,
            reason: `${from.login.name} viaja`,
            ...(theirs
                ? {
                      kind: "swap",
                      targetAssignmentId: theirs.of(to).id,
                      targetSchedulePublishedAt: theirs.of(to).publishedAt,
                  }
                : { kind: "handover", recipientPersonId: to.personId }),
        });

    // Served, declined and no response, once their Services are over
    const answered = await serving("2028-06-07", alice, bob);
    await answer(alice.context, answered.of(alice), "confirm");
    await answer(bob.context, answered.of(bob), "decline");
    // Zeca served once and asked to hand another over before he left the Church for good
    await serving("2028-06-14", alice, f.login);
    const last = await serving("2028-06-15", zeca);
    await answer(zeca.context, last.of(zeca), "confirm");
    await withdrawSwap(zeca.context, (await swap(zeca, await serving("2028-06-22", zeca), bob)).id);

    // Every outcome of a Swap or Handover; `fullChurch` leaves one voided by a Removal
    const [first, second] = [await serving("2028-06-21", alice), await serving("2028-06-28", bob)];
    await acceptSwap(bob.context, (await swap(alice, first, bob, second)).id);
    const refused = await serving("2028-07-19", alice);
    await refuseSwap(bob.context, (await swap(alice, refused, bob)).id);
    const withdrawn = await serving("2028-07-26", bob);
    await withdrawSwap(bob.context, (await swap(bob, withdrawn, alice)).id);
    await swap(alice, await serving("2028-08-02", alice), bob);

    // Cancelled, deleted, unscheduled and replanned Services
    await changeServiceStatus(context, (await serving("2028-08-09", bob)).service.id, "cancel");
    const unscheduled = await serving("2028-08-16", alice);
    await removeSchedule(context, { serviceId: unscheduled.service.id, ministryId: sound.id });
    await deleteService(context, unscheduled.service.id);

    // A Ministry that served before it was deleted, and a Position before it was archived
    const choir = await createMinistry(context, { name: "Choir", icon: "music", description: null });
    const soprano = await createPosition(context, choir.id, { name: "Soprano", defaultCoverage: 1 });
    await addMinistryPerson(context, choir.id, { personId: alice.personId });
    await addMinistryPerson(context, choir.id, { personId: bob.personId });
    await removeMinistryPerson(context, choir.id, bob.personId);
    await nameMinistryLeader(context, choir.id, { personId: bob.personId });
    await removeMinistryLeader(context, choir.id, bob.personId);
    const sung = await publishedService(context, {
        ...{ name: "Recital", localDate: "2028-07-05" },
        schedules: [
            {
                ministryId: choir.id,
                positions: [{ positionId: soprano.id }],
                assignments: [{ personId: alice.personId, positionId: soprano.id }],
            },
        ],
    });
    await answer(alice.context, sung.assignmentOf(choir.id, alice.personId), "confirm");
    const replanned = await createService(context, {
        ...{ name: "Replanned", localDate: "2028-08-30", startTime: "09:00", endTime: "11:00", endsNextDay: false },
        ministries: [{ ministryId: choir.id, positions: [{ positionId: soprano.id }] }],
    });
    await updateService(context, replanned.id, { ministries: [] });

    // A weekly series replanned, its pause called off, and one that is gone (no screen deletes a series yet)
    const inSound = [{ ministryId: sound.id, positions: [{ positionId: general, coverageOverride: 3 }] }];
    const midweek = { weekday: 3, startTime: "19:30", endTime: "20:30", endsNextDay: false };
    const series = await createServiceSeries(context, { ...midweek, name: "Midweek", ministries: inSound });
    await updateServiceSeries(context, series.id, { effectiveDate: "2028-09-06", name: "Spring midweek" });
    await updateServiceSeries(context, series.id, { effectiveDate: "2028-09-06", name: "Midweek" });
    await pauseServiceSeries(context, series.id, { pauseDate: "2028-09-13" });
    await resumeServiceSeries(context, series.id, { resumeDate: "2028-09-13" });
    const gone = await createServiceSeries(context, { ...midweek, name: "Gone" });
    await db.serviceSeries.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    // Consent in each state, under the second and the third version of the notice
    await updateChurch(context.actor, church.id, { requireConsent: true });
    await publishNotice(context, { summary: "Segunda versão" });
    const revoking = await managedPerson(context, { name: "Vera Revoga", email: "vera@example.com" });
    await revokeConsent(null, revoking.manageToken);
    await managedPerson(context, { name: "Davi Consente", email: "davi@example.com" });
    await registerPerson(context, { name: "Rui Recusa", email: "rui@example.com" });
    const request = (await queuedEmails()).findLast((email) => email.template === "consent-request");
    if (request?.template !== "consent-request") throw new Error("No Consent request was sent");
    await refuseConsent(null, request.props.url.split("/").at(-1)!, { version: 2, language: "en" });
    await registerPerson(context, { name: "Pia Pendente", email: "pia@example.com" });
    await publishNotice(context, { summary: "Terceira versão" });

    vi.setSystemTime(new Date("2028-07-10T12:00:00Z"));
    await removePerson(context, zeca.personId, { confirmation: "Zeca" });
    await archivePosition(context, choir.id, soprano.id);
    await deleteMinistry(context, choir.id);
    return { ...f, context: await resolveChurchContext(context.actor, { id: church.id }), alice, bob };
}

/** The rich Church, its copy, active and with an administrator of its own, and both files' contents. */
async function movedRichChurch() {
    const f = await richChurch();
    const instance = await instanceAdministrator({ name: "Ines Instância" });
    const file = await exportFile(f.context);
    const exportId = (await db.churchExport.findFirstOrThrow({ select: { id: true } })).id;
    const source = await opened(f.context, exportId);
    const { churchId } = await imported(instance.actor, file, "moved");
    const arrived = await db.church.findUniqueOrThrow({ where: { id: churchId! } });
    await db.church.update({ where: { id: churchId! }, data: { active: true } });
    const own = await regularLogin({ name: "Nina Nova" });
    await linkLogin(own.login, { id: churchId! }, { churchAdministrator: true });
    const copy = await resolveChurchContext(own.actor, { id: churchId! });
    return { ...f, instance, source, arrived, copy };
}

/** Everyone in the Church, active or not: the id of each by name, as its People screen lists them. */
async function peopleOf(context: ChurchContext) {
    const lists = await Promise.all(
        (["active", "inactive"] as const).map((filter) => listPersons(context, listPersonsQuery.parse({ filter, pageSize: 100 }))),
    );
    return new Map(lists.flatMap(({ data }) => data.map(({ id, name }) => [name, id] as const)));
}

/** The people the fixture gives a story each. */
const PEOPLE = [
    ...["Alice", "Bob", "Otávio Login", "Ivo Convidado", "Lia Menor", "Fábio Foto"],
    ...["Davi Consente", "Vera Revoga", "Rui Recusa", "Pia Pendente"],
];

/** Every Report over the Church's whole history, as this reader sees it, without the ids. */
async function reportsOf(context: ChurchContext) {
    const period = { from: "2028-01-01", to: "2028-12-31" };
    return {
        ministries: withoutIds(await reportMinistries(context)),
        schedules: withoutIds(await schedulesReport(context, schedulesQuery.parse(period))),
        participation: withoutIds(await participationReport(context, participationQuery.parse(period))),
        frequency: withoutIds(await frequencyReport(context, frequencyQuery.parse(period))),
        swaps: withoutIds(await swapHistoryReport(context, swapHistoryQuery.parse(period))),
    };
}

// Each test builds and moves the whole Church, which the default limit is short for beside the other workers
describe("a Church moved by export and import", { timeout: 60_000 }, () => {
    it("holds in its file rows of every kind it may have, deleted ones included", async () => {
        const { source } = await movedRichChurch();
        const empty = Object.entries(source.rows).filter(([, rows]) => rows.length === 0);
        expect(empty.map(([entity]) => entity)).toEqual([]);
        const deletable = Object.entries(source.rows).filter(([, [row]]) => row && "deletedAt" in row);
        expect(deletable.length).toBeGreaterThan(8);
        expect(deletable.filter(([, rows]) => rows.every(({ deletedAt }) => deletedAt === null)).map(([entity]) => entity)).toEqual([]);
        expect(new Set(source.rows.links!.map(({ consentState }) => consentState))).toEqual(
            new Set(["notRequested", "pending", "given", "refused", "revoked"]),
        );
        expect(new Set(source.rows.swapRequests!.map(({ status }) => status))).toEqual(
            new Set(["pending", "accepted", "refused", "withdrawn", "void"]),
        );
    });

    it("gives the same Reports over its whole history, to its administrators and to the Instance administrator", async () => {
        const { context, copy, instance } = await movedRichChurch();
        const source = await reportsOf(context);
        expect(source.participation).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ removed: true })]) });
        expect(await reportsOf(copy)).toEqual(source);

        const seenBy = async ({ church }: ChurchContext) => reportsOf(await resolveChurchContext(instance.actor, { id: church.id }));
        expect(await seenBy(copy)).toEqual(await seenBy(context));
    });

    it("gives each person who takes their login back the same Assignment history", async () => {
        const f = await movedRichChurch();
        await sendUnsentInvitations(f.copy);
        for (const job of await queuedJobs("persons.unsent-invitations")) await runUnsentInvitations(job);

        for (const login of [f.alice.login, f.bob.login, f.login]) {
            const sent = (await queuedEmails()).findLast((email) => email.template === "church-invite" && email.to === login.email);
            if (sent?.template !== "church-invite") throw new Error(`No Invitation was sent to ${login.email}`);
            await acceptInvitation(actorFor(login), sent.props.url.split("/").at(-1)!, {});

            // Their login is now in both Churches: one history, with the same rows in each
            const { entries } = await assignmentHistory(actorFor(login));
            const rowsIn = (churchId: string) =>
                withoutIds(entries.filter((entry) => entry.church.id === churchId).map(({ church: _, ...entry }) => entry));
            expect(rowsIn(f.church.id)).not.toEqual([]);
            expect(rowsIn(f.copy.church.id)).toEqual(rowsIn(f.church.id));
        }
    });

    it("says the same about each person: their details, Consent evidence, authorizations, Assignments and Swaps", async () => {
        const { context, copy } = await movedRichChurch();
        const [there, here] = [await peopleOf(context), await peopleOf(copy)];
        here.delete("Nina Nova");
        expect([...here.keys()]).toEqual([...there.keys()]);

        /** What the Church keeps of a person: not what it sent them, nor the logins of the source, who acted there. */
        const kept = async (reader: ChurchContext, personId: string) => {
            const data = await exportPersonData(reader, personId);
            const { church, identity, link, notifications: _notifications, invitation: _invitation, history, ...rest } = data;
            return withoutIds({
                ...rest,
                church: church.name,
                identity: { ...identity, photo: null },
                link: { ...link, churchAdministrator: null },
                history: history.map(({ actor: _actor, ...entry }) => entry),
            });
        };
        for (const name of PEOPLE) {
            expect({ name, kept: await kept(copy, here.get(name)!) }).toEqual({ name, kept: await kept(context, there.get(name)!) });
        }
        const photo = async (reader: ChurchContext, personId: string) =>
            new Response((await getPersonPhoto(reader, personId)).body).bytes();
        for (const name of ["Otávio Login", "Fábio Foto"]) {
            expect(await photo(copy, here.get(name)!)).toEqual(await photo(context, there.get(name)!));
        }
    });

    it("keeps every version of the Privacy notice under its number", async () => {
        const { context, copy } = await movedRichChurch();
        const versions = async (reader: ChurchContext) =>
            (await listNoticeVersions(reader, listNoticeVersionsQuery.parse({}))).data.map(({ publishedBy: _, ...version }) => version);
        const source = await versions(context);
        expect(source.map(({ number, summary }) => [number, summary])).toEqual([
            [3, "Terceira versão"],
            [2, "Segunda versão"],
            [1, null],
        ]);
        expect(await versions(copy)).toEqual(source);
    });

    it("leaves behind what is the person's own, every login, every link's nonce and the integrations", async () => {
        const { church, arrived } = await movedRichChurch();
        const left = async (churchId: string) => {
            const inChurch = { links: { some: { churchId } } };
            return {
                logins: await db.person.count({ where: { ...inChurch, userId: { not: null } } }),
                nonces: await db.link.count({
                    where: { churchId, OR: [{ consentNonce: { not: null } }, { consentManageNonce: { not: null } }] },
                }),
                ownUnavailabilities: await db.unavailability.count({ where: { person: inChurch } }),
                webhooks: await db.webhookEndpoint.count({ where: { churchId } }),
            };
        };
        // Only the administrator the test gave it has a login there
        expect(await left(arrived.id)).toEqual({ logins: 1, nonces: 0, ownUnavailabilities: 0, webhooks: 0 });
        const source = await left(church.id);
        for (const count of Object.values(source)) expect(count).toBeGreaterThan(0);
        expect(arrived).toMatchObject({ active: false, slug: "moved" });
    });

    it("preserves Person Ministry Position modes, active selections and archived-only specific states with remapped Position IDs", async () => {
        const { context } = await fullChurch();
        const music = await createMinistry(context, { name: "Music Transfer", description: null, icon: "music", color: "violet" });
        const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 1 });
        const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 2 });
        const guitar = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });

        const anyPerson = await registerPerson(context, { name: "Ana Any", phone: "+5511911111111" });
        const specificPerson = await registerPerson(context, { name: "Bruno Specific", phone: "+5511922222222" });
        const archivedOnlyPerson = await registerPerson(context, { name: "Carla Archived", phone: "+5511933333333" });

        await addMinistryPerson(context, music.id, { personId: anyPerson.id });
        await addMinistryPerson(context, music.id, { personId: specificPerson.id });
        await addMinistryPerson(context, music.id, { personId: archivedOnlyPerson.id });

        await updateMinistryPersonPositions(context, music.id, specificPerson.id, {
            allPositions: false,
            positionIds: [keyboard.id, vocals.id],
        });
        await updateMinistryPersonPositions(context, music.id, archivedOnlyPerson.id, {
            allPositions: false,
            positionIds: [guitar.id],
        });
        await archivePosition(context, music.id, guitar.id);

        const instance = await instanceAdministrator({ name: "Ines Transfer" });
        const file = await exportFile(context);
        const { churchId } = await imported(instance.actor, file, "moved-positions");
        await db.church.update({ where: { id: churchId! }, data: { active: true } });
        const own = await regularLogin({ name: "Nina Transfer" });
        await linkLogin(own.login, { id: churchId! }, { churchAdministrator: true });
        const copy = await resolveChurchContext(own.actor, { id: churchId! });

        const copyMusic = (await listMinistries(copy, listMinistriesQuery.parse({ search: "Music Transfer" }))).data[0]!;
        const copyPeople = (await listMinistryPeople(copy, copyMusic.id, listMinistryPeopleQuery.parse({}))).data;

        const copyAny = copyPeople.find(({ name }) => name === "Ana Any")!;
        const copySpecific = copyPeople.find(({ name }) => name === "Bruno Specific")!;
        const copyArchived = copyPeople.find(({ name }) => name === "Carla Archived")!;

        expect(copyAny).toMatchObject({ allPositions: true, positions: [], hasNoActivePositions: false });
        expect(copySpecific).toMatchObject({
            allPositions: false,
            positions: [
                { id: expect.any(String), name: "Keyboard" },
                { id: expect.any(String), name: "Vocals" },
            ],
            hasNoActivePositions: false,
        });
        // Position IDs are freshly remapped on import
        expect(copySpecific.positions.map(({ id }) => id)).not.toContain(keyboard.id);
        expect(copySpecific.positions.map(({ id }) => id)).not.toContain(vocals.id);
        expect(copyArchived).toMatchObject({ allPositions: false, positions: [], hasNoActivePositions: true });
    });
});
