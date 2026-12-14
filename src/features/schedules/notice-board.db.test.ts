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
import { versesIn } from "@test/helpers/verses";
import type { MonthlySchedule, SheetPosition, UnifiedSchedule } from "./schemas";
import { BLANK_LINE } from "./sheet-document";
import {
    addAssignment,
    getMonthlySchedule,
    getUnifiedSchedule,
    monthlyScheduleSheet,
    everyMinistrySheets,
    previewMonthSheets,
    publishSchedule,
    unifiedScheduleSheet,
    everyServiceSheets,
} from "./service";

// What a notice board shows: the Unified Schedule, every Published Schedule of one Service, and
// the Monthly Schedule, those of one Ministry in a month.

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

const positionLine = ({ name, people, vacancies }: SheetPosition) => {
    const who = people.map(({ person, awaitingConsent, removed }) =>
        person ? person.name : removed ? "(removed)" : awaitingConsent ? "(awaiting)" : "(unknown)",
    );
    return `${name ?? "-"}: ${[...who, `${vacancies} open`].join(", ")}`;
};

/** The content as lines, in order: "Ministry/Position: who, who, N open". */
const lines = ({ ministries }: UnifiedSchedule) =>
    ministries.flatMap((ministry) => ministry.positions.map((position) => `${ministry.name}/${positionLine(position)}`));

/** A month as lines, in order: "10 09:00 Service/Position: who, N open". */
const monthLines = ({ services }: MonthlySchedule) =>
    services.flatMap(({ service, positions }) =>
        positions.map((position) => `${service.localDate.slice(8)} ${service.startTime} ${service.name}/${positionLine(position)}`),
    );

/** A sheet as read on paper: its file, its pages, its text and how many blank lines it has. */
async function paperOf(file: Awaited<ReturnType<typeof unifiedScheduleSheet>>) {
    const { pages, strokes } = await readPdf(new Uint8Array(await new Response(file.body).arrayBuffer()));
    return { file, pages, text: pages.join(" "), blanks: strokes.reduce((sum, page) => sum + (page[BLANK_LINE] ?? 0), 0) };
}

const sheetAudits = (f: Fixture) => db.auditLog.findMany({ where: { churchId: f.church.id, action: "schedule.sheetGenerated" } });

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
    const paper = async (context: Parameters<typeof unifiedScheduleSheet>[0], serviceId: string) =>
        paperOf(await unifiedScheduleSheet(context, serviceId));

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
            expect(versesIn(text, "es-419").map(({ subjects }) => subjects)).toEqual([expect.arrayContaining(["services"])]);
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

describe("getMonthlySchedule", () => {
    const june = (ministryId: string) => ({ month: "2028-06", ministryId });

    it("reads a Ministry's Published Schedules of the month by date and time, with names and vacancies and no status", async () => {
        const f = await reportsChurch();
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id])));
        const at = (localDate: string, name: string, people: { personId: string }[], hours = {}) =>
            publishedService(f.admin, { name, localDate, ...hours, schedules: [operators(f, people, 2), singers(f, [alice!])] });
        await at("2028-07-01", "Next month", [alice!]);
        // Two Services on the same day, the later one created first
        await at("2028-06-10", "Youth worship", [bob!], { startTime: "17:00", endTime: "18:30" });
        const { service, assignmentOf } = await at("2028-06-10", "Sabbath", [alice!, bob!]);
        await at("2028-06-07", "Prayer", [bob!, alice!]);
        await answer(alice!.context, assignmentOf(f.sound.id, alice!.personId), "confirm");
        await answer(bob!.context, assignmentOf(f.sound.id, bob!.personId), "decline");

        const schedule = await getMonthlySchedule(f.admin, june(f.sound.id));

        expect(schedule).toMatchObject({ month: "2028-06", ministry: { ministryId: f.sound.id, name: "Sound" }, unpublished: [] });
        expect(monthLines(schedule)).toEqual([
            "07 09:00 Prayer/Operator: Bob, Alice, 0 open",
            "10 09:00 Sabbath/Operator: Alice, 1 open",
            "10 17:00 Youth worship/Operator: Bob, 1 open",
        ]);
        expect(schedule.services[1]).toEqual({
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
            positions: [
                {
                    positionId: f.operator.id,
                    name: "Operator",
                    people: [{ person: { personId: alice!.personId, name: "Alice" }, awaitingConsent: false, removed: false }],
                    vacancies: 1,
                },
            ],
        });
    });

    it("leaves out cancelled, paused and deleted Services and Drafts, and lists the Services still to publish", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const published = (localDate: string) =>
            publishedService(f.admin, { name: localDate, localDate, schedules: [operators(f, [alice])] });
        const planned = (name: string, localDate: string, ministries = [f.sound.id]) =>
            createService(f.admin, {
                ...{ name, localDate, startTime: "19:00", endTime: "20:00", endsNextDay: false },
                ministries: ministries.map((ministryId) => ({
                    ministryId,
                    positions: [{ positionId: ministryId === f.sound.id ? f.operator.id : f.singer }],
                })),
            });
        await published("2028-06-10");
        const [cancelled, paused, deleted] = [await published("2028-06-11"), await published("2028-06-12"), await published("2028-06-13")];
        await changeServiceStatus(f.admin, cancelled.service.id, "cancel");
        await db.service.update({ where: { id: paused.service.id }, data: { pausedAt: new Date() } });
        await db.service.update({ where: { id: deleted.service.id }, data: { deletedAt: new Date() } });
        const draft = await planned("Draft", "2028-06-15");
        await addAssignment(
            f.admin,
            { serviceId: draft.id, ministryId: f.sound.id },
            { personId: alice.personId, positionId: f.operator.id },
        );
        await planned("Absent", "2028-06-14");
        await planned("Music only", "2028-06-16", [f.music.id]);
        await planned("Next month", "2028-07-01");
        const called = await planned("Called off", "2028-06-17");
        await changeServiceStatus(f.admin, called.id, "cancel");

        const schedule = await getMonthlySchedule(f.admin, june(f.sound.id));

        expect(monthLines(schedule)).toEqual(["10 09:00 2028-06-10/Operator: Alice, 0 open"]);
        expect(schedule.unpublished.map(({ name, localDate, status }) => [name, localDate, status])).toEqual([
            ["Absent", "2028-06-14", "scheduled"],
            ["Draft", "2028-06-15", "scheduled"],
        ]);
    });

    it("lists an overnight Service on its start date only", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const vigil = await createService(f.admin, {
            ...{ name: "Vigil", localDate: "2028-06-30", startTime: "22:00", endTime: "02:00", endsNextDay: true },
            ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
        });
        const key = { serviceId: vigil.id, ministryId: f.sound.id };
        await addAssignment(f.admin, key, { personId: alice.personId, positionId: f.operator.id });
        await publishSchedule(f.admin, key);

        expect(monthLines(await getMonthlySchedule(f.admin, june(f.sound.id)))).toEqual(["30 22:00 Vigil/Operator: Alice, 0 open"]);
        expect((await getMonthlySchedule(f.admin, { month: "2028-07", ministryId: f.sound.id })).services).toEqual([]);
    });

    it("is read by a Church administrator about any Ministry and by a leader about those they lead", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        await publishedService(f.admin, {
            name: "Sabbath",
            localDate: "2028-06-10",
            schedules: [operators(f, [alice]), singers(f, [alice])],
        });
        const leader = await leaderOf(f, f.sound.id);
        const gone = await createMinistry(f.admin, { name: "Gone", icon: "users", description: null });
        await deleteMinistry(f.admin, gone.id);
        const { context: elsewhere } = await administeredChurch();
        const music = ["10 09:00 Sabbath/-: Alice, 0 open"];
        const sound = ["10 09:00 Sabbath/Operator: Alice, 0 open"];

        expect(monthLines(await getMonthlySchedule(f.admin, june(f.sound.id)))).toEqual(sound);
        expect(monthLines(await getMonthlySchedule(f.admin, june(f.music.id)))).toEqual(music);
        expect(monthLines(await getMonthlySchedule(leader.context, june(f.sound.id)))).toEqual(sound);

        const notFound = { status: 404, code: "MINISTRY_NOT_FOUND" };
        await expect(getMonthlySchedule(leader.context, june(f.music.id))).rejects.toMatchObject(notFound);
        await expect(getMonthlySchedule(f.admin, june(gone.id))).rejects.toMatchObject(notFound);
        await expect(getMonthlySchedule(elsewhere, june(f.sound.id))).rejects.toMatchObject(notFound);
        for (const context of [alice.context, await asInstance(f)]) {
            await expect(getMonthlySchedule(context, june(f.sound.id))).rejects.toMatchObject({ status: 403 });
        }
    });
});

describe("monthlyScheduleSheet", () => {
    const june = (ministryId: string) => ({ month: "2028-06", ministryId });

    it("is generated in the Church's language by whoever manages the Ministry, and audited without names", async () => {
        const f = await reportsChurch();
        await updateChurch(f.admin.actor, f.church.id, { defaultLanguage: "es-419", timeZone: "America/New_York" });
        const admin = await resolveChurchContext(f.admin.actor, { id: f.church.id });
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id])));
        await publishedService(f.admin, { name: "Culto", localDate: "2028-06-10", schedules: [operators(f, [alice!, bob!], 3)] });
        const leader = await leaderOf(f, f.sound.id);

        for (const context of [admin, leader.context]) {
            const { file, text, blanks } = await paperOf(await monthlyScheduleSheet(context, june(f.sound.id)));
            expect(file).toMatchObject({ contentType: "application/pdf", fileName: "Turno del mes - Sound - 2028-06.pdf" });
            expect(text).toContain("Junio de 2028 Sound 10 SÁB Culto 9:00 a.m. – 11:00 a.m. Operator Alice Bob ");
            expect(versesIn(text, "es-419").map(({ subjects }) => subjects)).toEqual([expect.arrayContaining(["schedules"])]);
            expect(text).toContain("Generada el 1 de junio de 2028 a las 8:00 a.m. · Advenia");
            expect(blanks).toBe(1);
        }

        const entries = await sheetAudits(f);
        expect(entries.map(({ userId }) => userId).sort()).toEqual([admin.actor.userId, leader.context.actor.userId].sort());
        for (const { metadata, entity } of entries) {
            expect(entity).toBe("schedule");
            expect(metadata).toEqual({ kind: "monthly", month: "2028-06", ministryIds: [f.sound.id] });
        }
    });

    it("names nobody awaiting a Consent the Church requires, though the administrator reads the name on screen", async () => {
        const f = await reportsChurch();
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id])));
        await publishedService(f.admin, { localDate: "2028-06-10", schedules: [operators(f, [alice!, bob!])] });
        await updateChurch(f.admin.actor, f.church.id, { requireConsent: true });
        await db.link.updateMany({ where: { personId: alice!.personId, churchId: f.church.id }, data: { consentState: "given" } });
        const admin = await resolveChurchContext(f.admin.actor, { id: f.church.id });

        expect(monthLines(await getMonthlySchedule(admin, june(f.sound.id)))[0]).toContain("Alice, Bob, 0 open");
        const { text, blanks } = await paperOf(await monthlyScheduleSheet(admin, june(f.sound.id)));
        expect(text).toContain("Operator Alice ");
        expect(text).not.toContain("Bob");
        expect(blanks).toBe(1);
    });

    it("refuses another Ministry's leader, who only serves and a month with nothing published, auditing none", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const { service } = await publishedService(f.admin, { localDate: "2028-06-10", schedules: [operators(f, [alice])] });
        const leader = await leaderOf(f, f.music.id);

        await expect(monthlyScheduleSheet(leader.context, june(f.sound.id))).rejects.toMatchObject({
            status: 404,
            code: "MINISTRY_NOT_FOUND",
        });
        for (const context of [alice.context, await asInstance(f)]) {
            await expect(monthlyScheduleSheet(context, june(f.sound.id))).rejects.toMatchObject({ status: 403 });
        }
        const nothing = { status: 409, code: "SCHEDULE_NOTHING_PUBLISHED" };
        await expect(monthlyScheduleSheet(leader.context, june(f.music.id))).rejects.toMatchObject(nothing);
        await changeServiceStatus(f.admin, service.id, "cancel");
        await expect(monthlyScheduleSheet(f.admin, june(f.sound.id))).rejects.toMatchObject(nothing);

        expect(await sheetAudits(f)).toEqual([]);
    });

    it("shares the 20 a minute of each login with the unified sheet", async () => {
        const f = await reportsChurch();
        const alice = await f.member("Alice", [f.sound.id]);
        const { service } = await publishedService(f.admin, { localDate: "2028-06-10", schedules: [operators(f, [alice])] });
        for (let count = 0; count < 19; count += 1) await unifiedScheduleSheet(f.admin, service.id);

        await expect(monthlyScheduleSheet(f.admin, june(f.sound.id))).resolves.toMatchObject({ contentType: "application/pdf" });
        await expect(monthlyScheduleSheet(f.admin, june(f.sound.id))).rejects.toMatchObject({ status: 429 });
    });
});

describe("the whole month at once", () => {
    const JUNE = "2028-06";

    /**
     * June 2028: on the 10th Sabbath (Sound and Music) and Youth worship (Music, Sound not published); on the 17th a
     * cancelled Service; on the 24th one nobody has published. Youth is in no plan.
     */
    async function wholeMonth() {
        const f = await reportsChurch();
        await createMinistry(f.admin, { name: "Youth", icon: "users", description: null });
        const [alice, bob] = await Promise.all(["Alice", "Bob"].map((name) => f.member(name, [f.sound.id, f.music.id])));
        const planned = (name: string, localDate: string, hours: { startTime: string; endTime: string }) =>
            createService(f.admin, {
                ...{ name, localDate, ...hours, endsNextDay: false },
                ministries: [
                    { ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] },
                    { ministryId: f.music.id, positions: [{ positionId: f.singer }] },
                ],
            });
        // The later Service of the day first
        const youth = await planned("Youth worship", "2028-06-10", { startTime: "17:00", endTime: "18:30" });
        const music = { serviceId: youth.id, ministryId: f.music.id };
        await addAssignment(f.admin, music, { personId: bob!.personId, positionId: f.singer });
        await publishSchedule(f.admin, music);
        const sabbath = await publishedService(f.admin, {
            name: "Sabbath",
            localDate: "2028-06-10",
            schedules: [operators(f, [alice!], 2), singers(f, [bob!])],
        });
        const off = await publishedService(f.admin, { name: "Called off", localDate: "2028-06-17", schedules: [operators(f, [alice!])] });
        await changeServiceStatus(f.admin, off.service.id, "cancel");
        const vespers = await planned("Vespers", "2028-06-24", { startTime: "18:00", endTime: "19:00" });
        return { ...f, alice: alice!, youth, sabbath: sabbath.service, vespers };
    }

    it("prints the month of every Ministry that published, by name, each on its own page, as one audited file", async () => {
        const f = await wholeMonth();

        const { file, pages, blanks } = await paperOf(await everyMinistrySheets(f.admin, JUNE));

        expect(file).toMatchObject({ contentType: "application/pdf", fileName: "Escala do mês - Todos os ministérios - 2028-06.pdf" });
        expect(pages).toHaveLength(2);
        // Each ends with a verse of its own, then the footer
        const endings = pages.map((page) => versesIn(page, "pt-BR").map(({ text, reference }) => `${text} ${reference} ${f.church.name}`));
        expect(endings.map(({ length }) => length)).toEqual([1, 1]);
        expect(pages[0]).toContain(
            `Junho de 2028 Music 10 SÁB Sabbath 09:00 – 11:00 Bob 10 SÁB Youth worship 17:00 – 18:30 Bob ${endings[0]![0]}`,
        );
        expect(pages[1]).toContain(`Junho de 2028 Sound 10 SÁB Sabbath 09:00 – 11:00 Operator Alice ${endings[1]![0]}`);
        expect(blanks).toBe(1);
        expect((await sheetAudits(f)).map(({ metadata, userId }) => ({ metadata, userId }))).toEqual([
            { metadata: { kind: "monthly", month: JUNE, ministryIds: [f.music.id, f.sound.id] }, userId: f.admin.actor.userId },
        ]);
    });

    it("prints the unified sheet of every Service that has one, by date and time, each on its own page, as one audited file", async () => {
        const f = await wholeMonth();

        const { file, pages } = await paperOf(await everyServiceSheets(f.admin, JUNE));

        expect(file).toMatchObject({ contentType: "application/pdf", fileName: "Escala geral - Todos os cultos do mês - 2028-06.pdf" });
        expect(pages).toHaveLength(2);
        expect(pages[0]).toContain("Sabbath Sábado, 10 de junho de 2028 · 09:00 – 11:00 Music Bob Sound Operator Alice");
        expect(pages[1]).toContain("Youth worship Sábado, 10 de junho de 2028 · 17:00 – 18:30 Music Bob");
        expect(pages[1]).not.toContain("Sound");
        expect((await sheetAudits(f)).map(({ metadata }) => metadata)).toEqual([
            { kind: "unified", month: JUNE, ministryIds: [f.music.id, f.sound.id] },
        ]);
    });

    it("tells what is not published before printing, by Service and Ministry, cancelled Services left out", async () => {
        const f = await wholeMonth();

        const { published, unpublished } = await previewMonthSheets(f.admin, { month: JUNE });

        expect(published.map(({ id }) => id)).toEqual([f.sabbath.id, f.youth.id]);
        expect(unpublished.map(({ service, ministries }) => [service.id, ministries])).toEqual([
            [f.youth.id, [{ ministryId: f.sound.id, name: "Sound" }]],
            [
                f.vespers.id,
                [
                    { ministryId: f.music.id, name: "Music" },
                    { ministryId: f.sound.id, name: "Sound" },
                ],
            ],
        ]);
    });

    it("tells a Ministry's leader the same of that Ministry alone", async () => {
        const f = await wholeMonth();
        const leader = await leaderOf(f, f.sound.id);

        const { published, unpublished } = await previewMonthSheets(leader.context, { month: JUNE, ministryId: f.sound.id });

        expect(published.map(({ id }) => id)).toEqual([f.sabbath.id]);
        expect(unpublished.map(({ service, ministries }) => [service.id, ministries])).toEqual([
            [f.youth.id, [{ ministryId: f.sound.id, name: "Sound" }]],
            [f.vespers.id, [{ ministryId: f.sound.id, name: "Sound" }]],
        ]);
        await expect(previewMonthSheets(leader.context, { month: JUNE, ministryId: f.music.id })).rejects.toMatchObject({ status: 404 });
    });

    it("tells which Services' hours are under review, and prints them at the hours announced", async () => {
        const f = await reportsChurch();
        await updateChurch(f.admin.actor, f.church.id, { timeZone: "America/New_York" });
        const alice = await f.member("Alice", [f.sound.id]);
        const { service } = await publishedService(f.admin, { name: "Vigil", localDate: "2028-11-04", schedules: [operators(f, [alice])] });
        // 01:30 happens twice that night in New York
        await updateService(f.admin, service.id, { localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" });

        for (const ministryId of [undefined, f.sound.id]) {
            const { published } = await previewMonthSheets(f.admin, { month: "2028-11", ministryId });
            expect(published.map(({ name, timeStatus }) => [name, timeStatus])).toEqual([["Vigil", "pending"]]);
        }
        const monthly = await paperOf(await monthlyScheduleSheet(f.admin, { month: "2028-11", ministryId: f.sound.id }));
        expect(monthly.text).toContain("5 DOM Vigil 01:30 – 03:00 Operator Alice");
        expect((await paperOf(await everyServiceSheets(f.admin, "2028-11"))).text).toContain("5 de novembro de 2028 · 01:30 – 03:00");
    });

    it("leaves a deleted Ministry out of both and of what is not published", async () => {
        const f = await wholeMonth();
        vi.setSystemTime(new Date("2028-06-26T12:00:00Z"));
        await db.ministry.update({ where: { id: f.sound.id }, data: { deletedAt: new Date() } });

        expect((await paperOf(await everyMinistrySheets(f.admin, JUNE))).pages).toHaveLength(1);
        expect((await paperOf(await everyServiceSheets(f.admin, JUNE))).text).not.toContain("Sound");
        const { unpublished } = await previewMonthSheets(f.admin, { month: JUNE });
        expect(unpublished.map(({ ministries }) => ministries.map(({ name }) => name))).toEqual([["Music"]]);
    });

    it("is only for Church administrators, and refuses a month with nothing published, auditing none", async () => {
        const f = await wholeMonth();
        const leader = await leaderOf(f, f.sound.id);
        const preview = (context: typeof f.admin, month: string) => previewMonthSheets(context, { month });
        const every = [everyMinistrySheets, everyServiceSheets, preview];

        for (const context of [leader.context, f.alice.context, await asInstance(f)]) {
            for (const generate of every) await expect(generate(context, JUNE)).rejects.toMatchObject({ status: 403 });
        }
        for (const generate of [everyMinistrySheets, everyServiceSheets]) {
            await expect(generate(f.admin, "2028-07")).rejects.toMatchObject({ status: 409, code: "SCHEDULE_NOTHING_PUBLISHED" });
        }
        expect(await previewMonthSheets(f.admin, { month: "2028-07" })).toEqual({ published: [], unpublished: [] });
        expect(await sheetAudits(f)).toEqual([]);
    });

    it("counts each file once against the 20 a minute", async () => {
        const f = await wholeMonth();
        for (let count = 0; count < 18; count += 1) await unifiedScheduleSheet(f.admin, f.sabbath.id);

        await everyMinistrySheets(f.admin, JUNE);
        await everyServiceSheets(f.admin, JUNE);
        for (const generate of [everyMinistrySheets, everyServiceSheets]) {
            await expect(generate(f.admin, JUNE)).rejects.toMatchObject({ status: 429 });
        }
    });
});
