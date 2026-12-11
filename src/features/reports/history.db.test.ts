import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, deleteMinistry } from "@/features/ministries/service";
import { registerPerson } from "@/features/persons/service";
import { removePerson } from "@/features/privacy/service";
import { changeServiceStatus } from "@/features/services/service";
import { acceptSwap, createSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import {
    administeredChurch,
    answer,
    apiKeyActorFor,
    deactivateChurchRow,
    deactivateLink,
    linkLogin,
    publishedService,
    regularLogin,
} from "@test/db/factories";
import { reportsChurch } from "@test/db/reports";
import { participationQuery } from "./schemas";
import { assignmentHistory, assignmentHistoryFile, assignmentHistoryFormat, participationReport } from "./service";

// My Assignment history: a person's own Assignments across every Church where they have a Link.

afterEach(() => vi.useRealTimers());

/** Alice, with a login, serving in Sound and Music of the Reports Church (São Paulo), and her Church context there. */
async function historyFixture() {
    const f = await reportsChurch();
    const alice = await regularLogin({ name: "Alice" });
    await linkLogin(alice.login, f.church);
    for (const ministryId of [f.sound.id, f.music.id]) await addMinistryPerson(f.admin, ministryId, { personId: alice.login.personId });
    const aliceIn = async (church: { id: string }) => resolveChurchContext(alice.actor, { id: church.id });
    /** A Service of the Church on that date with Alice as the only person of one Position */
    const serving = async (
        admin: typeof f.admin,
        ministryId: string,
        positionId: string,
        localDate: string,
        name = `Service ${localDate}`,
    ) => {
        const published = await publishedService(admin, {
            name,
            localDate,
            schedules: [{ ministryId, positions: [{ positionId }], assignments: [{ personId: alice.login.personId, positionId }] }],
        });
        return { service: published.service, assignment: published.assignmentOf(ministryId, alice.login.personId) };
    };
    return { ...f, alice, aliceIn, serving };
}

describe("assignmentHistory", () => {
    it("lists every Assignment across Churches, newest Service first, with its status, and counts them", async () => {
        const f = await historyFixture();
        const own = await f.aliceIn(f.church);
        const served = await f.serving(f.admin, f.sound.id, f.operator.id, "2028-06-03", "Sabbath");
        const silent = await f.serving(f.admin, f.music.id, f.singer, "2028-06-06");
        const declined = await f.serving(f.admin, f.sound.id, f.operator.id, "2028-06-17");
        const cancelled = await f.serving(f.admin, f.sound.id, f.operator.id, "2028-06-20");
        const upcoming = await f.serving(f.admin, f.sound.id, f.operator.id, "2028-06-24");
        await f.serving(f.admin, f.sound.id, f.operator.id, "2028-07-01");
        await answer(own, served.assignment, "confirm");
        await answer(own, declined.assignment, "decline");
        await answer(own, cancelled.assignment, "confirm");
        await answer(own, upcoming.assignment, "confirm");
        await changeServiceStatus(f.admin, cancelled.service.id, "cancel");
        // A second Church, in Nairobi
        const nairobi = await administeredChurch({ name: "Kibera", timeZone: "Africa/Nairobi" });
        await linkLogin(f.alice.login, nairobi.church);
        const choir = await createMinistry(nairobi.context, { name: "Choir", icon: "music", description: null });
        await addMinistryPerson(nairobi.context, choir.id, { personId: f.alice.login.personId });
        const away = await f.serving(nairobi.context, choir.id, `implicit:${choir.id}`, "2028-06-14", "Ibada");

        vi.setSystemTime(new Date("2028-06-12T12:00:00Z"));
        const history = await assignmentHistory(f.alice.actor);

        expect(history.entries.map(({ service, status }) => [service.localDate, status])).toEqual([
            ["2028-07-01", "pending"],
            ["2028-06-24", "confirmedUpcoming"],
            ["2028-06-20", "cancelled"],
            ["2028-06-17", "declined"],
            ["2028-06-14", "pending"],
            ["2028-06-06", "noResponse"],
            ["2028-06-03", "served"],
        ]);
        expect(history.counts).toEqual({ served: 1, confirmedUpcoming: 1, pending: 2, declined: 1 });
        expect(history.entries.at(-1)).toEqual({
            id: served.assignment.id,
            church: { id: f.church.id, name: f.church.name, slug: f.church.slug, deactivated: false },
            ministry: { id: f.sound.id, name: "Sound", deleted: false },
            service: {
                id: served.service.id,
                name: "Sabbath",
                localDate: "2028-06-03",
                startTime: "09:00",
                endTime: "11:00",
                endsNextDay: false,
                timeZone: "America/Sao_Paulo",
            },
            positionName: "Operator",
            status: "served",
        });
        expect(history.entries.find(({ id }) => id === away.assignment.id)).toMatchObject({
            church: { id: nairobi.church.id, name: "Kibera", deactivated: false },
            ministry: { name: "Choir" },
            service: { name: "Ibada", timeZone: "Africa/Nairobi" },
            // The implicit Position: General
            positionName: null,
        });
        expect(history.entries.find(({ id }) => id === silent.assignment.id)?.positionName).toBeNull();
    });

    it("keeps a Church where the Link is inactive, a deactivated Church and a deleted Ministry, each marked, and drops a removed Link's rows", async () => {
        const f = await historyFixture();
        const inactive = await f.serving(f.admin, f.sound.id, f.operator.id, "2028-06-03");
        await deactivateLink((await db.link.findFirstOrThrow({ where: { churchId: f.church.id, personId: f.alice.login.personId } }))!);

        const closed = await administeredChurch({ name: "Closed" });
        await linkLogin(f.alice.login, closed.church);
        const youth = await createMinistry(closed.context, { name: "Youth", icon: "users", description: null });
        await addMinistryPerson(closed.context, youth.id, { personId: f.alice.login.personId });
        const deactivated = await f.serving(closed.context, youth.id, `implicit:${youth.id}`, "2028-06-04");
        vi.setSystemTime(new Date("2028-06-06T12:00:00Z"));
        await deleteMinistry(closed.context, youth.id);
        await deactivateChurchRow(closed.church);

        const left = await administeredChurch({ name: "Left" });
        await linkLogin(f.alice.login, left.church);
        const band = await createMinistry(left.context, { name: "Band", icon: "music", description: null });
        await addMinistryPerson(left.context, band.id, { personId: f.alice.login.personId });
        await f.serving(left.context, band.id, `implicit:${band.id}`, "2028-06-20");
        await removePerson(left.context, f.alice.login.personId, { confirmation: "Alice" });

        const history = await assignmentHistory(f.alice.actor);

        expect(
            history.entries.map(({ id, church, ministry }) => ({
                id,
                church: [church.name, church.deactivated],
                ministry: [ministry.name, ministry.deleted],
            })),
        ).toEqual([
            { id: deactivated.assignment.id, church: ["Closed", true], ministry: ["Youth", true] },
            { id: inactive.assignment.id, church: [f.church.name, false], ministry: ["Sound", false] },
        ]);
    });

    it("shows the Assignment taken by Swap and not the one given away, and never a minor's to their Guardian", async () => {
        const f = await historyFixture();
        const bob = await regularLogin({ name: "Bob" });
        await linkLogin(bob.login, f.church);
        await addMinistryPerson(f.admin, f.sound.id, { personId: bob.login.personId });
        const bobIn = await resolveChurchContext(bob.actor, { id: f.church.id });
        const given = await f.serving(f.admin, f.sound.id, f.operator.id, "2028-06-10");
        const bobService = await publishedService(f.admin, {
            localDate: "2028-06-17",
            schedules: [
                {
                    ministryId: f.sound.id,
                    positions: [{ positionId: f.operator.id }],
                    assignments: [{ personId: bob.login.personId, positionId: f.operator.id }],
                },
            ],
        });
        const bobAssignment = bobService.assignmentOf(f.sound.id, bob.login.personId);
        const swap = await createSwap(await f.aliceIn(f.church), {
            kind: "swap",
            requesterAssignmentId: given.assignment.id,
            requesterSchedulePublishedAt: given.assignment.publishedAt,
            targetAssignmentId: bobAssignment.id,
            targetSchedulePublishedAt: bobAssignment.publishedAt,
            reason: null,
        });
        await acceptSwap(bobIn, swap.id);
        // A minor in Alice's care, assigned too
        const minor = await registerPerson(f.admin, {
            name: "Young Alice",
            birthDate: "2016-04-12",
            guardian: { name: "Alice", email: f.alice.login.email },
        });
        await addMinistryPerson(f.admin, f.music.id, { personId: minor.id });
        await publishedService(f.admin, {
            localDate: "2028-06-24",
            schedules: [
                {
                    ministryId: f.music.id,
                    positions: [{ positionId: f.singer }],
                    assignments: [{ personId: minor.id, positionId: f.singer }],
                },
            ],
        });

        const history = await assignmentHistory(f.alice.actor);

        expect(history.entries.map(({ service, status }) => [service.localDate, status])).toEqual([["2028-06-17", "confirmedUpcoming"]]);
        expect((await assignmentHistory(bob.actor)).entries.map(({ service }) => service.localDate)).toEqual(["2028-06-10"]);
    });

    it("is empty for a login without a Link, and readable with an API key of the person", async () => {
        const f = await historyFixture();
        await f.serving(f.admin, f.sound.id, f.operator.id, "2028-06-03");
        const stranger = await regularLogin({ name: "Stranger" });

        expect(await assignmentHistory(stranger.actor)).toEqual({
            counts: { served: 0, confirmedUpcoming: 0, pending: 0, declined: 0 },
            entries: [],
        });
        expect((await assignmentHistory(apiKeyActorFor(f.alice.login, ["read"]))).entries).toHaveLength(1);
    });

    it("writes the CSV in the person's language, one row per entry", async () => {
        const f = await historyFixture();
        await db.user.update({ where: { id: f.alice.login.id }, data: { locale: "pt-BR" } });
        await f.serving(f.admin, f.sound.id, f.operator.id, "2028-06-03", "Culto de Sábado");

        const file = await assignmentHistoryFile(f.alice.actor, await assignmentHistory(f.alice.actor));

        expect(file.fileName).toMatch(/^assignment-history-\d{4}-\d{2}-\d{2}\.csv$/);
        expect(file.contentType).toBe("text/csv; charset=utf-8");
        const lines = (await new Response(file.body).text()).replace(String.fromCodePoint(0xfeff), "").trim().split("\n");
        expect(lines).toEqual([
            "Igreja,Ministério,Culto,Data,Horário,Fuso horário,Função,Situação",
            `${f.church.name},Sound,Culto de Sábado,2028-06-03,09:00–11:00,America/Sao_Paulo,Operator,Pendente`,
        ]);
    });

    it("is served as JSON or CSV only: xlsx and PDF are not acceptable", () => {
        expect(assignmentHistoryFormat("text/csv")).toBe("csv");
        for (const accept of ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/pdf"]) {
            expect(() => assignmentHistoryFormat(accept)).toThrow(
                expect.objectContaining({ status: 406, code: "REPORT_FORMAT_NOT_ACCEPTABLE" }),
            );
        }
    });

    it("is never audited and shares the 20-a-minute Report budget of the login", async () => {
        const f = await historyFixture();
        const auditCount = await db.auditLog.count({ where: { action: "report.generated" } });
        for (let request = 0; request < 10; request += 1) await assignmentHistory(f.alice.actor);
        expect(await db.auditLog.count({ where: { action: "report.generated" } })).toBe(auditCount);

        // Alice, also a Church administrator elsewhere, spends the rest on a Church Report
        const own = await administeredChurch();
        await linkLogin(f.alice.login, own.church, { churchAdministrator: true });
        const asAdministrator = await resolveChurchContext(f.alice.actor, { id: own.church.id });
        const june = participationQuery.parse({ from: "2028-06-01", to: "2028-06-30" });
        for (let request = 0; request < 10; request += 1) await participationReport(asAdministrator, june);

        await expect(assignmentHistory(f.alice.actor)).rejects.toMatchObject({ status: 429, code: "TOO_MANY_REQUESTS" });
    });
});
