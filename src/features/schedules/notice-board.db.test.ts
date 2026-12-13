import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { createMinistry, deleteMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { createPosition, updatePosition } from "@/features/positions/service";
import { removePerson } from "@/features/privacy/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService, updateService } from "@/features/services/service";
import { acceptSwap, createSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import { administeredChurch, answer, instanceAdministrator, linkLogin, publishedService, regularLogin } from "@test/db/factories";
import { reportsChurch } from "@test/db/reports";
import { readPdf } from "@test/helpers/pdf";
import type { UnifiedSchedule } from "./schemas";
import { BLANK_LINE } from "./sheet-pdf";
import { addAssignment, getUnifiedSchedule, publishSchedule, unifiedScheduleSheet } from "./service";

// The Unified Schedule: every Published Schedule of one Service, read together.

afterEach(() => vi.useRealTimers());

type Fixture = Awaited<ReturnType<typeof reportsChurch>>;

/** Sound with one Operator, filled by these people. */
const operators = (f: Fixture, people: { personId: string }[], coverage = Math.max(people.length, 1)) => ({
    ministryId: f.sound.id,
    positions: [{ positionId: f.operator.id, coverage }],
    assignments: people.map(({ personId }) => ({ personId, positionId: f.operator.id })),
});

const singers = (f: Fixture, people: { personId: string }[], coverage = Math.max(people.length, 1)) => ({
    ministryId: f.music.id,
    positions: [{ positionId: f.singer, coverage }],
    assignments: people.map(({ personId }) => ({ personId, positionId: f.singer })),
});

/** The content as lines, in order: "Ministry/Position: who, who, N open". */
const lines = ({ ministries }: UnifiedSchedule) =>
    ministries.flatMap((ministry) =>
        ministry.positions.map(({ name, people, vacancies }) => {
            const who = people.map(({ person, awaitingConsent, removed }) =>
                person ? person.name : removed ? "(removed)" : awaitingConsent ? "(awaiting)" : "(unknown)",
            );
            return `${ministry.name}/${name ?? "-"}: ${[...who, `${vacancies} open`].join(", ")}`;
        }),
    );

/** A leader of one Ministry, with their own Church context. */
async function leaderOf(f: Fixture, ministryId: string, name = "Leader") {
    const login = await regularLogin({ name });
    await linkLogin(login.login, f.church);
    await nameMinistryLeader(f.admin, ministryId, { personId: login.login.personId });
    return { personId: login.login.personId, context: await resolveChurchContext(login.actor, { id: f.church.id }) };
}

const asInstance = async (f: Fixture) => resolveChurchContext((await instanceAdministrator()).actor, { id: f.church.id });

describe("getUnifiedSchedule", () => {
    it("reads every Published Schedule of the Service by Ministry name, with names and vacancies and no status", async () => {
        const f = await reportsChurch();
        const [alice, bob, carol] = await Promise.all(["Alice", "Bob", "Carol"].map((name) => f.member(name, [f.sound.id])));
        const { service, assignmentOf } = await publishedService(f.admin, {
            name: "Sabbath",
            localDate: "2028-06-10",
            schedules: [operators(f, [alice!, bob!]), singers(f, [carol!, alice!], 1)],
        });
        await answer(alice!.context, assignmentOf(f.sound.id, alice!.personId), "confirm");
        await answer(bob!.context, assignmentOf(f.sound.id, bob!.personId), "decline");

        expect(await getUnifiedSchedule(carol!.context, service.id)).toEqual({
            service: {
                id: service.id,
                name: "Sabbath",
                localDate: "2028-06-10",
                startTime: "09:00",
                endTime: "11:00",
                endsNextDay: false,
                timeZone: "America/Sao_Paulo",
                status: "scheduled",
                timeStatus: "resolved",
                hasStarted: false,
            },
            ministries: [
                {
                    ministryId: f.music.id,
                    name: "Music",
                    positions: [
                        {
                            positionId: f.singer,
                            name: null,
                            people: [
                                { person: { personId: carol!.personId, name: "Carol" }, awaitingConsent: false, removed: false },
                                { person: { personId: alice!.personId, name: "Alice" }, awaitingConsent: false, removed: false },
                            ],
                            vacancies: 0,
                        },
                    ],
                },
                {
                    ministryId: f.sound.id,
                    name: "Sound",
                    positions: [
                        {
                            positionId: f.operator.id,
                            name: "Operator",
                            people: [{ person: { personId: alice!.personId, name: "Alice" }, awaitingConsent: false, removed: false }],
                            vacancies: 1,
                        },
                    ],
                },
            ],
            unpublished: [],
            canPrint: false,
        });
    });

    it("shows no Draft, and names the Ministries that have not published only to those who may print", async () => {
        const f = await reportsChurch();
        const youth = await createMinistry(f.admin, { name: "Youth", icon: "users", description: null });
        const alice = await f.member("Alice", [f.sound.id]);
        const { id: serviceId } = await createService(f.admin, {
            name: "Sabbath",
            localDate: "2028-06-10",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [
                { ministryId: youth.id, positions: [{ positionId: implicitPositionId(youth.id) }] },
                { ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] },
                { ministryId: f.music.id, positions: [{ positionId: f.singer }] },
            ],
        });
        const sound = { serviceId, ministryId: f.sound.id };
        await addAssignment(f.admin, sound, { personId: alice.personId, positionId: f.operator.id });
        const leader = await leaderOf(f, f.music.id);
        const waiting = [
            { ministryId: f.music.id, name: "Music" },
            { ministryId: f.sound.id, name: "Sound" },
            { ministryId: youth.id, name: "Youth" },
        ];
        const instance = await asInstance(f);

        // Nothing published yet: only whoever may print learns the Service's plan
        for (const context of [f.admin, leader.context]) {
            expect(await getUnifiedSchedule(context, serviceId)).toMatchObject({ ministries: [], unpublished: waiting, canPrint: true });
        }
        for (const context of [alice.context, instance]) {
            await expect(getUnifiedSchedule(context, serviceId)).rejects.toMatchObject({ status: 404, code: "SERVICE_NOT_FOUND" });
        }

        await publishSchedule(f.admin, sound);

        for (const context of [f.admin, leader.context]) {
            const schedule = await getUnifiedSchedule(context, serviceId);
            expect(lines(schedule)).toEqual(["Sound/Operator: Alice, 0 open"]);
            expect(schedule).toMatchObject({ unpublished: [waiting[0], waiting[2]], canPrint: true });
        }
        for (const context of [alice.context, instance]) {
            const schedule = await getUnifiedSchedule(context, serviceId);
            expect(lines(schedule)).toEqual(["Sound/Operator: Alice, 0 open"]);
            expect(schedule).toMatchObject({ unpublished: [], canPrint: false });
        }
    });

    it("shows whoever holds the place after an accepted Swap and an accepted Handover", async () => {
        const f = await reportsChurch();
        const [alice, bob, carol] = await Promise.all(["Alice", "Bob", "Carol"].map((name) => f.member(name, [f.sound.id])));
        const first = await publishedService(f.admin, { localDate: "2028-06-10", schedules: [operators(f, [alice!])] });
        const second = await publishedService(f.admin, { localDate: "2028-06-17", schedules: [operators(f, [bob!])] });
        const aliceFirst = first.assignmentOf(f.sound.id, alice!.personId);
        const bobSecond = second.assignmentOf(f.sound.id, bob!.personId);
        const swap = await createSwap(alice!.context, {
            kind: "swap",
            requesterAssignmentId: aliceFirst.id,
            requesterSchedulePublishedAt: aliceFirst.publishedAt,
            targetAssignmentId: bobSecond.id,
            targetSchedulePublishedAt: bobSecond.publishedAt,
            reason: null,
        });
        expect(lines(await getUnifiedSchedule(f.admin, first.service.id))).toEqual(["Sound/Operator: Alice, 0 open"]);
        await acceptSwap(bob!.context, swap.id);
        expect(lines(await getUnifiedSchedule(f.admin, first.service.id))).toEqual(["Sound/Operator: Bob, 0 open"]);
        expect(lines(await getUnifiedSchedule(f.admin, second.service.id))).toEqual(["Sound/Operator: Alice, 0 open"]);

        const third = await publishedService(f.admin, { localDate: "2028-06-24", schedules: [operators(f, [alice!])] });
        const held = third.assignmentOf(f.sound.id, alice!.personId);
        const handover = await createSwap(alice!.context, {
            kind: "handover",
            requesterAssignmentId: held.id,
            requesterSchedulePublishedAt: held.publishedAt,
            recipientPersonId: carol!.personId,
            reason: null,
        });
        await acceptSwap(carol!.context, handover.id);
        expect(lines(await getUnifiedSchedule(f.admin, third.service.id))).toEqual(["Sound/Operator: Carol, 0 open"]);
    });

    it("keeps the Positions as published: name, order and target, the implicit one unnamed", async () => {
        const f = await reportsChurch();
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.music.id])));
        const service = await createService(f.admin, {
            name: "Sabbath",
            localDate: "2028-06-10",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.music.id, positions: [{ positionId: f.singer }] }],
        });
        const key = { serviceId: service.id, ministryId: f.music.id };
        // An explicit Position joins the plan beside the implicit one it was planned with
        const keyboard = await createPosition(f.admin, f.music.id, { name: "Keyboard", defaultCoverage: 2 });
        await db.servicePosition.create({
            data: {
                serviceId: service.id,
                ministryId: f.music.id,
                positionId: keyboard.id,
                positionKey: keyboard.id,
                coverage: 2,
                coverageSource: "position",
            },
        });
        await db.servicePosition.updateMany({ where: { serviceId: service.id }, data: { needsReview: false } });
        await addAssignment(f.admin, key, { personId: alice!.personId, positionId: keyboard.id });
        await addAssignment(f.admin, key, { personId: bob!.personId, positionId: f.singer });
        await publishSchedule(f.admin, key);
        const published = ["Music/Keyboard: Alice, 1 open", "Music/-: Bob, 0 open"];
        expect(lines(await getUnifiedSchedule(f.admin, service.id))).toEqual(published);

        await updatePosition(f.admin, f.music.id, keyboard.id, { name: "Piano", defaultCoverage: 5 });

        expect(lines(await getUnifiedSchedule(f.admin, service.id))).toEqual(published);
    });

    it("shows a removed person in the past without a name, still holding the place", async () => {
        const f = await reportsChurch();
        const [alice, gone] = await Promise.all(["Alice", "Gone"].map((name) => f.member(name, [f.sound.id])));
        const { service } = await publishedService(f.admin, { localDate: "2028-06-03", schedules: [operators(f, [alice!, gone!], 3)] });
        vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
        await removePerson(f.admin, gone!.personId, { confirmation: "Gone" });

        expect(lines(await getUnifiedSchedule(alice!.context, service.id))).toEqual(["Sound/Operator: Alice, (removed), 1 open"]);
    });

    it("names someone awaiting Consent to that Ministry's managers and to themselves only, while the Church requires it", async () => {
        const f = await reportsChurch();
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id, f.music.id])));
        const leader = await leaderOf(f, f.sound.id);
        const instance = await instanceAdministrator();
        const { service } = await publishedService(f.admin, {
            localDate: "2028-06-10",
            schedules: [operators(f, [alice!, bob!]), singers(f, [bob!])],
        });
        const seenBy = async (actor: typeof f.admin.actor) =>
            lines(await getUnifiedSchedule(await resolveChurchContext(actor, { id: f.church.id }), service.id));
        const everyone = ["Music/-: Bob, 0 open", "Sound/Operator: Alice, Bob, 0 open"];
        expect(await seenBy(alice!.actor)).toEqual(everyone);
        expect(await seenBy(instance.actor)).toEqual(everyone);

        await updateChurch(f.admin.actor, f.church.id, { requireConsent: true });
        await db.link.updateMany({ where: { personId: alice!.personId, churchId: f.church.id }, data: { consentState: "given" } });

        expect(await seenBy(f.admin.actor)).toEqual(everyone);
        expect(await seenBy(bob!.actor)).toEqual(everyone);
        // A leader of Sound does not manage Music
        expect(await seenBy(leader.context.actor)).toEqual(["Music/-: (awaiting), 0 open", "Sound/Operator: Alice, Bob, 0 open"]);
        for (const { actor } of [alice!, instance]) {
            expect(await seenBy(actor)).toEqual(["Music/-: (awaiting), 0 open", "Sound/Operator: Alice, (awaiting), 0 open"]);
        }
    });

    it("opens a cancelled Service with no printing, and one whose hours need review", async () => {
        const f = await reportsChurch();
        await updateChurch(f.admin.actor, f.church.id, { timeZone: "America/New_York" });
        const alice = await f.member("Alice", [f.sound.id]);
        const { service } = await publishedService(f.admin, { localDate: "2028-11-04", schedules: [operators(f, [alice])] });
        // 01:30 happens twice that night in New York
        await updateService(f.admin, service.id, { localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" });

        expect(await getUnifiedSchedule(f.admin, service.id)).toMatchObject({
            service: { timeStatus: "pending", localDate: "2028-11-05", startTime: "01:30" },
            canPrint: true,
        });

        await changeServiceStatus(f.admin, service.id, "cancel");

        for (const context of [f.admin, alice.context]) {
            const schedule = await getUnifiedSchedule(context, service.id);
            expect(schedule).toMatchObject({ service: { status: "cancelled" }, canPrint: false });
            expect(lines(schedule)).toEqual(["Sound/Operator: Alice, 0 open"]);
        }
    });

    it("leaves out a deleted Ministry's Schedule", async () => {
        const f = await reportsChurch();
        const youth = await createMinistry(f.admin, { name: "Youth", icon: "users", description: null });
        const alice = await f.member("Alice", [f.sound.id, youth.id]);
        const usher = implicitPositionId(youth.id);
        const { service } = await publishedService(f.admin, {
            localDate: "2028-06-03",
            schedules: [
                operators(f, [alice]),
                {
                    ministryId: youth.id,
                    positions: [{ positionId: usher }],
                    assignments: [{ personId: alice.personId, positionId: usher }],
                },
            ],
        });
        vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
        await deleteMinistry(f.admin, youth.id);

        const schedule = await getUnifiedSchedule(f.admin, service.id);

        expect(lines(schedule)).toEqual(["Sound/Operator: Alice, 0 open"]);
        expect(schedule.unpublished).toEqual([]);
    });

    it("answers 404 for a deleted, a paused and another Church's Service", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const [gone, paused, kept] = [
            await publishedService(f.admin, { localDate: "2028-06-10", schedules: [operators(f, [alice])] }),
            await publishedService(f.admin, { localDate: "2028-06-11", schedules: [operators(f, [alice])] }),
            await publishedService(f.admin, { localDate: "2028-06-12", schedules: [operators(f, [alice])] }),
        ];
        await db.service.update({ where: { id: gone.service.id }, data: { deletedAt: new Date() } });
        await db.service.update({ where: { id: paused.service.id }, data: { pausedAt: new Date() } });
        const { context: elsewhere } = await administeredChurch();

        const notFound = { status: 404, code: "SERVICE_NOT_FOUND" };
        await expect(getUnifiedSchedule(f.admin, gone.service.id)).rejects.toMatchObject(notFound);
        await expect(getUnifiedSchedule(f.admin, paused.service.id)).rejects.toMatchObject(notFound);
        await expect(getUnifiedSchedule(elsewhere, kept.service.id)).rejects.toMatchObject(notFound);
    });
});

describe("unifiedScheduleSheet", () => {
    const sheetAudits = (f: Fixture) => db.auditLog.findMany({ where: { churchId: f.church.id, action: "schedule.sheetGenerated" } });

    /** The sheet as read on paper: its text and how many blank lines it has. */
    async function paper(context: Parameters<typeof unifiedScheduleSheet>[0], serviceId: string) {
        const file = await unifiedScheduleSheet(context, serviceId);
        const { pages, strokes } = await readPdf(new Uint8Array(await new Response(file.body).arrayBuffer()));
        return { file, text: pages.join(" "), blanks: strokes.reduce((sum, page) => sum + (page[BLANK_LINE] ?? 0), 0) };
    }

    it("is generated by a Church administrator and any Ministry leader, in the Church's language, and audited without names", async () => {
        const f = await reportsChurch();
        await updateChurch(f.admin.actor, f.church.id, { defaultLanguage: "es-419", timeZone: "America/New_York" });
        const admin = await resolveChurchContext(f.admin.actor, { id: f.church.id });
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id])));
        const { service, assignmentOf } = await publishedService(f.admin, {
            name: "Culto: manhã/tarde",
            localDate: "2028-06-10",
            schedules: [operators(f, [alice!, bob!], 3)],
        });
        await answer(alice!.context, assignmentOf(f.sound.id, alice!.personId), "confirm");
        // Music has nothing at this Service: leading any Ministry is enough
        const leader = await leaderOf(f, f.music.id);

        for (const context of [admin, leader.context]) {
            const { file, text, blanks } = await paper(context, service.id);
            expect(file).toMatchObject({
                contentType: "application/pdf",
                fileName: "Turno general - Culto manhã tarde - 2028-06-10.pdf",
            });
            expect(text).toContain("Sábado, 10 de junio de 2028 · 9:00 a.m. – 11:00 a.m. Sound Operator Alice Bob ");
            expect(text).toContain("Generada el 1 de junio de 2028 a las 8:00 a.m. · Advenia");
            expect(blanks).toBe(1);
        }

        const entries = await sheetAudits(f);
        expect(entries.map(({ userId }) => userId).sort()).toEqual([admin.actor.userId, leader.context.actor.userId].sort());
        for (const { metadata, entity } of entries) {
            expect(entity).toBe("schedule");
            expect(metadata).toEqual({ kind: "unified", serviceId: service.id, ministryIds: [f.sound.id] });
        }
    });

    it("names nobody awaiting a Consent the Church requires, for an administrator too, nor a removed person", async () => {
        const f = await reportsChurch();
        const [alice, bob, gone] = await Promise.all(["Alice", "Bob", "Gone"].map((name) => f.member(name, [f.sound.id])));
        const { service } = await publishedService(f.admin, {
            localDate: "2028-06-03",
            schedules: [operators(f, [bob!, gone!, alice!], 4)],
        });
        expect((await paper(f.admin, service.id)).text).toContain("Operator Bob Gone Alice");

        await updateChurch(f.admin.actor, f.church.id, { requireConsent: true });
        await db.link.updateMany({ where: { personId: alice!.personId, churchId: f.church.id }, data: { consentState: "given" } });
        vi.setSystemTime(new Date("2028-06-05T12:00:00Z"));
        await removePerson(f.admin, gone!.personId, { confirmation: "Gone" });
        const admin = await resolveChurchContext(f.admin.actor, { id: f.church.id });

        const { text, blanks } = await paper(admin, service.id);
        expect(text).toContain("Operator Alice ");
        expect(text).not.toMatch(/Bob|Gone|consent|removed/i);
        expect(blanks).toBe(3);
    });

    it("refuses who only serves and the Instance administrator, a cancelled Service and one with nothing published, auditing none", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const { service } = await publishedService(f.admin, { localDate: "2028-06-10", schedules: [operators(f, [alice])] });
        const empty = await createService(f.admin, {
            name: "Vespers",
            localDate: "2028-06-11",
            startTime: "18:00",
            endTime: "19:00",
            endsNextDay: false,
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        const { context: elsewhere } = await administeredChurch();

        for (const context of [alice.context, await asInstance(f)]) {
            await expect(unifiedScheduleSheet(context, service.id)).rejects.toMatchObject({ status: 403 });
        }
        await expect(unifiedScheduleSheet(elsewhere, service.id)).rejects.toMatchObject({ status: 404, code: "SERVICE_NOT_FOUND" });
        await expect(unifiedScheduleSheet(f.admin, empty.id)).rejects.toMatchObject({ status: 409, code: "SCHEDULE_NOTHING_PUBLISHED" });
        await changeServiceStatus(f.admin, service.id, "cancel");
        await expect(unifiedScheduleSheet(f.admin, service.id)).rejects.toMatchObject({ status: 409, code: "SCHEDULE_SERVICE_CANCELLED" });
        await getUnifiedSchedule(f.admin, service.id);

        expect(await sheetAudits(f)).toEqual([]);
    });

    it("prints a Service whose hours need review, at its announced hours", async () => {
        const f = await reportsChurch();
        await updateChurch(f.admin.actor, f.church.id, { timeZone: "America/New_York" });
        const alice = await f.member("Alice", [f.sound.id]);
        const { service } = await publishedService(f.admin, { localDate: "2028-11-04", schedules: [operators(f, [alice])] });
        await updateService(f.admin, service.id, { localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" });

        expect((await paper(f.admin, service.id)).text).toContain("Domingo, 5 de novembro de 2028 · 01:30 – 03:00");
    });

    it("generates 20 a minute per login", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const { service } = await publishedService(f.admin, { localDate: "2028-06-10", schedules: [operators(f, [alice])] });
        const leader = await leaderOf(f, f.music.id);
        for (let count = 0; count < 20; count += 1) await unifiedScheduleSheet(f.admin, service.id);

        await expect(unifiedScheduleSheet(f.admin, service.id)).rejects.toMatchObject({ status: 429 });
        await expect(unifiedScheduleSheet(leader.context, service.id)).resolves.toMatchObject({ contentType: "application/pdf" });
        expect(await sheetAudits(f)).toHaveLength(21);
    });
});
