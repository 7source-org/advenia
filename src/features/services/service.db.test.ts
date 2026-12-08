import { Temporal } from "@js-temporal/polyfill";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { createMinistry, deleteMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { archivePosition, createPosition, updatePosition } from "@/features/positions/service";
import {
    apiKeyActorFor,
    administeredChurch,
    instanceAdministrator,
    linkLogin,
    regularLogin,
    writeLegacyServiceStart,
} from "@test/db/factories";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { paginationQuery } from "@/lib/api/pagination";
import { db } from "@/lib/db";
import { localHour } from "./local-time";
import { listServicesQuery } from "./schemas";
import {
    createService,
    createServiceSeries,
    listServiceSeries,
    listSelectableServiceMinistries,
    materializeServiceRange,
    deleteService,
    getService,
    getServiceSeries,
    listServices,
    pauseServiceSeries,
    reconcileServiceTimeZoneRules,
    resolveServiceTime,
    resumeServiceSeries,
    changeServiceStatus,
    updateService,
    updateServiceSeries,
} from "./service";

const overnight = { name: "Watch night", localDate: "2027-12-31", startTime: "23:00", endTime: "01:00", endsNextDay: true };
const month = (value: string) => listServicesQuery.parse({ month: value });

describe("One-off Services", () => {
    it("preserves local hours and lists overnight Services in their local start month", async () => {
        const { context } = await administeredChurch();
        const service = await createService(context, overnight);

        expect(service).toMatchObject({
            ...overnight,
            timeZone: "America/Sao_Paulo",
            startsAt: new Date("2028-01-01T02:00:00Z"),
            endsAt: new Date("2028-01-01T04:00:00Z"),
        });
        const ordinary = await createService(context, { ...overnight, startTime: "09:00", endTime: "10:30", endsNextDay: false });
        expect(ordinary).toMatchObject({ startsAt: new Date("2027-12-31T12:00Z"), endsAt: new Date("2027-12-31T13:30Z") });
        expect((await listServices(context, month("2027-12"))).data.map(({ id }) => id)).toEqual([ordinary.id, service.id]);
        expect((await listServices(context, month("2028-01"))).data).toEqual([]);
        expect((await listChurchAuditLogs(context, listAuditLogsQuery.parse({}))).data).toEqual(
            expect.arrayContaining([expect.objectContaining({ action: "service.create", entityId: service.id })]),
        );

        await expect(createService(context, { ...overnight, endsNextDay: false })).rejects.toMatchObject({
            code: "INVALID_SERVICE_INTERVAL",
        });
    });

    it("limits reads to Church administrators, Ministry leaders and Instance administrators", async () => {
        const { church, context } = await administeredChurch();
        const other = await administeredChurch();
        const service = await createService(context, overnight);
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        await expect(listServices(memberContext, month("2027-12"))).rejects.toMatchObject({ status: 403 });

        const ministry = await createMinistry(context, { name: "Music", icon: "users", description: null });
        await nameMinistryLeader(context, ministry.id, { personId: member.login.personId });
        const keyContext = await resolveChurchContext(apiKeyActorFor(member.login), { id: church.id });
        expect((await listServices(keyContext, month("2027-12"))).data).toEqual([service]);
        await expect(createService(keyContext, overnight)).rejects.toMatchObject({ status: 403 });
        await expect(resolveChurchContext(keyContext.actor, { id: other.church.id })).rejects.toMatchObject({ status: 404 });
        expect((await listServices(other.context, month("2027-12"))).data).toEqual([]);

        const instance = await instanceAdministrator();
        const readOnly = await resolveChurchContext(instance.actor, { id: church.id });
        expect((await listServices(readOnly, month("2027-12"))).data).toEqual([service]);
        await expect(createService(readOnly, overnight)).rejects.toMatchObject({ status: 403 });
    });
});

describe("Resolving unusual Service times", () => {
    const repeated = { name: "Early worship", localDate: "2027-11-07", startTime: "01:15", endTime: "02:30", endsNextDay: false };

    it("stores skipped hours as pending and accepts only a valid replacement from a Church administrator", async () => {
        const { church, context } = await administeredChurch({ timeZone: "America/New_York" });
        const service = await createService(context, { ...repeated, localDate: "2027-03-14", startTime: "02:15", endTime: "04:00" });
        expect(service).toMatchObject({
            timeStatus: "pending",
            startsAt: null,
            endsAt: new Date("2027-03-14T08:00Z"),
            pendingTimes: { start: { reason: "skipped", offsets: [] }, end: null },
        });
        const instance = await instanceAdministrator();
        const reader = await resolveChurchContext(instance.actor, { id: church.id });
        expect((await listServices(reader, month("2027-03"))).data).toEqual([service]);
        const start = { kind: "time" as const, time: "03:15" };
        await expect(resolveServiceTime(reader, service.id, { start })).rejects.toMatchObject({ status: 403 });
        await expect(resolveServiceTime(context, service.id, { start: { ...start, time: "02:45" } })).rejects.toMatchObject({
            code: "SERVICE_TIME_NOT_UNIQUE",
        });
        const resolved = await resolveServiceTime(context, service.id, { start }, service.updatedAt);
        expect(resolved).toMatchObject({
            timeStatus: "resolved",
            startTime: "03:15",
            startsAt: new Date("2027-03-14T07:15Z"),
            endsAt: service.endsAt,
            pendingTimes: { start: null, end: null },
        });
        await expect(resolveServiceTime(context, service.id, { start }, service.updatedAt)).rejects.toMatchObject({ status: 412 });
    });

    it("keeps a feasible interval when skipped endpoints need replacement times", async () => {
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const spring = { ...repeated, localDate: "2027-03-14", startTime: "02:15", endTime: "02:30" };
        await expect(createService(context, { ...spring, startTime: "23:59" })).rejects.toMatchObject({
            code: "INVALID_SERVICE_INTERVAL",
        });

        const pending = await createService(context, spring);
        expect((await listServices(context, month("2027-03"))).days).toEqual([
            { localDate: spring.localDate, count: 1, pendingStartCount: 1, pendingEndCount: 1 },
        ]);
        await expect(resolveServiceTime(context, pending.id, { start: { kind: "time", time: "23:59" } })).rejects.toMatchObject({
            code: "INVALID_SERVICE_INTERVAL",
        });
        const partial = await resolveServiceTime(context, pending.id, { start: { kind: "time", time: "03:15" } });
        expect(partial.timeStatus).toBe("pending");
        const resolved = await resolveServiceTime(context, pending.id, { end: { kind: "time", time: "03:45" } });
        expect(resolved.timeStatus).toBe("resolved");
    });

    it.each([
        ["-04:00", "2027-11-07T05:15Z"],
        ["-05:00", "2027-11-07T06:15Z"],
    ])("uses the selected offset %s for a repeated local hour", async (offset, instant) => {
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const service = await createService(context, repeated);
        expect(service.pendingTimes.start).toEqual({ reason: "repeated", offsets: ["-04:00", "-05:00"] });
        await expect(resolveServiceTime(context, service.id, { start: { kind: "offset", offset: "+01:00" } })).rejects.toMatchObject({
            code: "INVALID_SERVICE_TIME_CHOICE",
        });
        const resolved = await resolveServiceTime(context, service.id, { start: { kind: "offset", offset } });
        expect(resolved).toMatchObject({
            timeStatus: "resolved",
            startTime: "01:15",
            startsAt: new Date(instant),
            endsAt: new Date("2027-11-07T07:30Z"),
        });
    });

    it("resolves both endpoints independently and validates the interval on the actual timeline", async () => {
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const service = await createService(context, { ...repeated, startTime: "01:50", endTime: "01:10" });
        const earlier = { kind: "offset", offset: "-04:00" } as const;
        const later = { kind: "offset", offset: "-05:00" } as const;
        expect(service.pendingTimes).toEqual({
            start: { reason: "repeated", offsets: ["-04:00", "-05:00"] },
            end: { reason: "repeated", offsets: ["-04:00", "-05:00"] },
        });
        await expect(resolveServiceTime(context, service.id, { start: later })).rejects.toMatchObject({ code: "INVALID_SERVICE_INTERVAL" });
        await expect(resolveServiceTime(context, service.id, { start: earlier, end: earlier })).rejects.toMatchObject({
            code: "INVALID_SERVICE_INTERVAL",
        });
        const partial = await resolveServiceTime(context, service.id, { end: later });
        expect(partial).toMatchObject({
            timeStatus: "pending",
            startsAt: null,
            endsAt: new Date("2027-11-07T06:10Z"),
            pendingTimes: { end: null },
        });
        const resolved = await resolveServiceTime(context, service.id, { start: earlier });
        expect(resolved).toMatchObject({
            timeStatus: "resolved",
            startsAt: new Date("2027-11-07T05:50Z"),
            endsAt: new Date("2027-11-07T06:10Z"),
        });
    });

    it("resolves an overnight end on the following date and accounts for changing offsets even at unique hours", async () => {
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const service = await createService(context, {
            ...repeated,
            localDate: "2027-11-06",
            startTime: "23:00",
            endTime: "01:15",
            endsNextDay: true,
        });
        expect(service).toMatchObject({ startsAt: new Date("2027-11-07T03:00Z"), endsAt: null, pendingTimes: { start: null } });
        const resolved = await resolveServiceTime(context, service.id, { end: { kind: "offset", offset: "-05:00" } });
        expect(resolved).toMatchObject({ endsAt: new Date("2027-11-07T06:15Z"), localDate: "2027-11-06", endsNextDay: true });

        const spring = await createService(context, { ...repeated, localDate: "2027-03-14", startTime: "01:15", endTime: "03:15" });
        expect(spring).toMatchObject({
            startsAt: new Date("2027-03-14T06:15Z"),
            endsAt: new Date("2027-03-14T07:15Z"),
            timeStatus: "resolved",
        });
    });
});

describe("Service lifecycle", () => {
    afterEach(() => vi.useRealTimers());

    it("replans future hours, rejects stale or cross-Church writes, and keeps a cancelled Service until deletion", async () => {
        vi.setSystemTime(new Date("2027-12-01T12:00Z"));
        const { context } = await administeredChurch();
        const other = await administeredChurch();
        const created = await createService(context, overnight);
        await expect(updateService(other.context, created.id, { name: "Other" })).rejects.toMatchObject({ status: 404 });

        const moved = await updateService(
            context,
            created.id,
            {
                name: "Evening worship",
                localDate: "2028-01-01",
                startTime: "19:00",
                endTime: "20:00",
                endsNextDay: false,
            },
            created.updatedAt,
        );
        expect(moved).toMatchObject({
            name: "Evening worship",
            localDate: "2028-01-01",
            startsAt: new Date("2028-01-01T22:00Z"),
            endsAt: new Date("2028-01-01T23:00Z"),
        });
        await expect(updateService(context, moved.id, { name: "Stale" }, created.updatedAt)).rejects.toMatchObject({ status: 412 });
        await expect(updateService(context, moved.id, { localDate: "2027-11-30" })).rejects.toMatchObject({ code: "SERVICE_STARTED" });
        const cancelled = await changeServiceStatus(context, moved.id, "cancel", moved.updatedAt);
        expect((await listServices(context, month("2028-01"))).data).toEqual([cancelled]);
        expect(cancelled.status).toBe("cancelled");
        await expect(deleteService(context, moved.id, moved.updatedAt)).rejects.toMatchObject({ status: 412 });
        const reopened = await changeServiceStatus(context, moved.id, "reopen", cancelled.updatedAt);
        expect(reopened).toMatchObject({ id: moved.id, status: "scheduled" });
        await deleteService(context, moved.id, reopened.updatedAt);
        expect((await listServices(context, month("2028-01"))).data).toEqual([]);
        await expect(getService(context, moved.id)).rejects.toMatchObject({ status: 404 });
        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({}));
        expect(data.filter(({ entityId }) => entityId === moved.id).map(({ action }) => action)).toEqual(
            expect.arrayContaining(["service.update", "service.cancel", "service.reopen", "service.delete"]),
        );
    });

    it("makes every lifecycle operation read-only at the start instant", async () => {
        vi.setSystemTime(new Date("2028-01-01T01:59:59Z"));
        const { context } = await administeredChurch();
        const created = await createService(context, overnight);
        const cancelled = await changeServiceStatus(context, created.id, "cancel");
        vi.setSystemTime(new Date("2028-01-01T02:00Z"));
        expect(await getService(context, created.id)).toMatchObject({ status: "cancelled", hasStarted: true });
        await expect(updateService(context, created.id, { name: "History" })).rejects.toMatchObject({ code: "SERVICE_STARTED" });
        await expect(changeServiceStatus(context, created.id, "reopen")).rejects.toMatchObject({ code: "SERVICE_STARTED" });
        await expect(changeServiceStatus(context, created.id, "cancel")).rejects.toMatchObject({ code: "SERVICE_STARTED" });
        await expect(deleteService(context, cancelled.id)).rejects.toMatchObject({ code: "SERVICE_STARTED" });
        await expect(resolveServiceTime(context, cancelled.id, { end: { kind: "time", time: "01:30" } })).rejects.toMatchObject({
            code: "SERVICE_STARTED",
        });
    });

    it("preserves an explicit repeated offset when editing only the name or the end", async () => {
        vi.setSystemTime(new Date("2027-10-01T12:00Z"));
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const created = await createService(context, {
            ...overnight,
            localDate: "2027-11-07",
            startTime: "01:15",
            endTime: "02:30",
            endsNextDay: false,
        });
        const resolved = await resolveServiceTime(context, created.id, { start: { kind: "offset", offset: "-05:00" } });
        expect(await updateService(context, created.id, { name: "Worship", endTime: "03:00" })).toMatchObject({
            startsAt: resolved.startsAt,
            timeStatus: "resolved",
        });
    });
});

describe("Weekly Service series", () => {
    afterEach(() => vi.useRealTimers());

    it("defaults to the Church's local date and creates only occurrences that have yet to start", async () => {
        vi.setSystemTime(new Date("2027-04-01T01:00Z"));
        const { context } = await administeredChurch();
        const series = await createServiceSeries(context, {
            name: "Midweek worship",
            weekday: 3,
            startTime: "22:00",
            endTime: "23:30",
            endsNextDay: false,
        });
        expect(series.effectiveStartDate).toBe("2027-03-31");
        expect((await listServiceSeries(context, paginationQuery.parse({}))).data).toEqual([series]);
        expect((await listServices(context, month("2027-03"))).data).toEqual([]);
        const april = await listServices(context, month("2027-04"));
        expect(april.data.map(({ localDate, seriesId, originalWeek }) => ({ localDate, seriesId, originalWeek }))).toEqual([
            { localDate: "2027-04-07", seriesId: series.id, originalWeek: "2027-04-05" },
            { localDate: "2027-04-14", seriesId: series.id, originalWeek: "2027-04-12" },
            { localDate: "2027-04-21", seriesId: series.id, originalWeek: "2027-04-19" },
            { localDate: "2027-04-28", seriesId: series.id, originalWeek: "2027-04-26" },
        ]);
    });

    it("materialises an overnight occurrence once across concurrent reads and a week crossing two months", async () => {
        vi.setSystemTime(new Date("2027-03-30T12:00Z"));
        const { context } = await administeredChurch();
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/services",
            description: null,
            events: ["service.created"],
        });
        const series = await createServiceSeries(context, {
            name: "Weekly vigil",
            weekday: 6,
            effectiveStartDate: "2027-04-01",
            startTime: "23:00",
            endTime: "01:00",
            endsNextDay: true,
        });
        const [march, april, concurrent] = await Promise.all([
            listServices(context, month("2027-03")),
            listServices(context, month("2027-04")),
            listServices(context, month("2027-04")),
        ]);
        expect(march.data).toEqual([]);
        expect(april.data).toEqual(concurrent.data);
        expect(april.data).toHaveLength(4);
        expect(april.data[0]).toMatchObject({
            seriesId: series.id,
            originalWeek: "2027-03-29",
            localDate: "2027-04-03",
            startsAt: new Date("2027-04-04T02:00Z"),
            endsAt: new Date("2027-04-04T04:00Z"),
        });
        expect((await listChurchAuditLogs(context, listAuditLogsQuery.parse({}))).data).toEqual(
            expect.arrayContaining([expect.objectContaining({ action: "service-series.create", entityId: series.id })]),
        );
        const audits = (await listChurchAuditLogs(context, listAuditLogsQuery.parse({}))).data;
        expect(
            audits
                .filter(({ action }) => action === "service.generate")
                .map(({ entityId }) => entityId)
                .sort(),
        ).toEqual(april.data.map(({ id }) => id).sort());
        const deliveries = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(deliveries.data).toHaveLength(april.data.length);
        expect(deliveries.data.map(({ payload }) => payload)).toEqual(
            expect.arrayContaining(
                april.data.map(({ id }) =>
                    expect.objectContaining({
                        type: "service.created",
                        data: expect.objectContaining({ id, seriesId: series.id }),
                    }),
                ),
            ),
        );
    });

    it("materialises pending repeated starts and skipped overnight ends", async () => {
        vi.setSystemTime(new Date("2027-01-01T12:00Z"));
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const overnightSeries = await createServiceSeries(context, {
            name: "Overnight",
            weekday: 6,
            startTime: "23:00",
            endTime: "02:30",
            endsNextDay: true,
        });
        const dawn = await createServiceSeries(context, {
            name: "Dawn",
            weekday: 7,
            startTime: "01:15",
            endTime: "02:30",
            endsNextDay: false,
        });
        expect((await listServices(context, month("2027-03"))).data).toContainEqual(
            expect.objectContaining({
                seriesId: overnightSeries.id,
                localDate: "2027-03-13",
                timeStatus: "pending",
                pendingTimes: { start: null, end: { reason: "skipped", offsets: [] } },
            }),
        );
        expect((await listServices(context, month("2027-11"))).data).toContainEqual(
            expect.objectContaining({
                seriesId: dawn.id,
                localDate: "2027-11-07",
                timeStatus: "pending",
                pendingTimes: { start: { reason: "repeated", offsets: ["-04:00", "-05:00"] }, end: null },
            }),
        );
    });

    it("can materialise and resolve a repeated start while its later occurrence is still future", async () => {
        vi.setSystemTime(new Date("2027-11-07T05:30Z"));
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        await createServiceSeries(context, {
            name: "Dawn worship",
            weekday: 7,
            startTime: "01:15",
            endTime: "02:30",
            endsNextDay: false,
        });
        const [first] = (await listServices(context, month("2027-11"))).data;
        expect(first).toMatchObject({ localDate: "2027-11-07", timeStatus: "pending", hasStarted: false });
        await expect(resolveServiceTime(context, first.id, { start: { kind: "offset", offset: "-04:00" } })).rejects.toMatchObject({
            code: "SERVICE_STARTED",
        });
        expect(await resolveServiceTime(context, first.id, { start: { kind: "offset", offset: "-05:00" } })).toMatchObject({
            startsAt: new Date("2027-11-07T06:15Z"),
            exceptionFields: ["startTime"],
        });
    });

    it("lets a Ministry leader materialise the Church calendar without managing its series", async () => {
        vi.setSystemTime(new Date("2027-03-30T12:00Z"));
        const { context, church } = await administeredChurch();
        const other = await administeredChurch();
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const ministry = await createMinistry(context, { name: "Music", icon: "users", description: null });
        await nameMinistryLeader(context, ministry.id, { personId: member.login.personId });
        const leader = await resolveChurchContext(member.actor, { id: church.id });
        const pattern = { name: "Weekly worship", weekday: 6, startTime: "10:00", endTime: "11:00", endsNextDay: false };
        await createServiceSeries(context, pattern);
        await expect(createServiceSeries(leader, pattern)).rejects.toMatchObject({ status: 403 });
        expect((await listServices(leader, month("2027-04"))).data).toHaveLength(4);
        expect((await listServices(other.context, month("2027-04"))).data).toEqual([]);
    });
});

describe("Exceptions to a weekly Service series", () => {
    afterEach(() => vi.useRealTimers());

    it("retains the original week across months and lets a moved occurrence share its destination week", async () => {
        vi.setSystemTime(new Date("2027-03-01T12:00Z"));
        const { context } = await administeredChurch();
        const series = await createServiceSeries(context, {
            name: "Weekly worship",
            weekday: 6,
            effectiveStartDate: "2027-03-27",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
        });
        const [original] = (await listServices(context, month("2027-03"))).data;
        const moved = await updateService(context, original.id, { localDate: "2027-04-03", name: "Special worship" }, original.updatedAt);
        expect(moved).toMatchObject({
            originalWeek: "2027-03-22",
            localDate: "2027-04-03",
            seriesId: series.id,
            exceptionFields: ["name", "localDate"],
        });
        expect((await listServices(context, month("2027-03"))).data).toEqual([]);
        const april = await listServices(context, month("2027-04"));
        expect(april.data.filter(({ localDate }) => localDate === moved.localDate)).toEqual(
            expect.arrayContaining([
                moved,
                expect.objectContaining({ name: "Weekly worship", originalWeek: "2027-03-29", seriesId: series.id, exceptionFields: [] }),
            ]),
        );
        expect(april.days[0]).toMatchObject({ localDate: "2027-04-03", count: 2 });
    });

    it("keeps cancellation visible, reopens the same occurrence and durably suppresses a deletion", async () => {
        vi.setSystemTime(new Date("2027-03-01T12:00Z"));
        const { context } = await administeredChurch();
        await createServiceSeries(context, {
            name: "Weekly worship",
            weekday: 6,
            effectiveStartDate: "2027-04-01",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
        });
        const query = month("2027-04");
        const [first, second] = (await listServices(context, query)).data;
        const cancelled = await changeServiceStatus(context, first.id, "cancel");
        expect((await listServices(context, query)).data[0]).toEqual(cancelled);
        const reopened = await changeServiceStatus(context, first.id, "reopen");
        expect(reopened).toMatchObject({ id: first.id, status: "scheduled", seriesId: first.seriesId });
        await deleteService(context, first.id);
        const fromAnotherClient = await resolveChurchContext(context.actor, { id: context.church.id });
        expect((await listServices(fromAnotherClient, query)).data[0]).toEqual(second);
        expect((await listServices(context, query)).data).toHaveLength(3);
        vi.setSystemTime(second.startsAt!);
        await expect(deleteService(context, second.id)).rejects.toMatchObject({ code: "SERVICE_STARTED" });
    });

    it("records only individually edited fields and selected endpoints for a pending Service", async () => {
        vi.setSystemTime(new Date("2027-10-01T12:00Z"));
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        await createServiceSeries(context, {
            name: "Dawn",
            weekday: 7,
            startTime: "01:15",
            endTime: "02:30",
            endsNextDay: false,
        });
        const query = month("2027-11");
        const [first, second] = (await listServices(context, query)).data;
        const resolved = await resolveServiceTime(context, first.id, { start: { kind: "offset", offset: "-05:00" } });
        expect(resolved).toMatchObject({ exceptionFields: ["startTime"], startsAt: new Date("2027-11-07T06:15Z") });
        const edited = await updateService(context, first.id, {
            name: "Special dawn",
            localDate: "2027-11-07",
            startTime: "01:15",
            endTime: "02:30",
            endsNextDay: false,
        });
        expect(edited).toMatchObject({ exceptionFields: ["name", "startTime"], startsAt: resolved.startsAt });
        expect((await listServices(context, query)).data.slice(0, 2)).toEqual([edited, second]);
    });
});

describe("Effective-dated changes to a Service series", () => {
    afterEach(() => vi.useRealTimers());

    it("moves inherited weekdays across months and holds the original week for an individually moved Service", async () => {
        vi.setSystemTime(new Date("2027-03-01T12:00Z"));
        const { context } = await administeredChurch();
        const series = await createServiceSeries(context, {
            name: "Weekly worship",
            weekday: 6,
            effectiveStartDate: "2027-03-20",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
        });
        const april = (await listServices(context, month("2027-04"))).data;
        await updateService(context, april[1].id, { localDate: "2027-05-08", name: "Special worship" });
        await deleteService(context, april[2].id);
        await changeServiceStatus(context, april[3].id, "cancel");
        const updatedSeries = await updateServiceSeries(
            context,
            series.id,
            { effectiveDate: "2027-03-29", weekday: 3, name: "Midweek worship" },
            series.updatedAt,
        );
        expect(updatedSeries).toMatchObject({
            id: series.id,
            weekday: 3,
            name: "Midweek worship",
            patternEffectiveDate: "2027-03-29",
        });

        // Open May before March (out of order) to confirm revisions govern unmaterialised months too.
        const may = (await listServices(context, month("2027-05"))).data;
        expect(may.map(({ localDate }) => localDate)).toEqual(["2027-05-05", "2027-05-08", "2027-05-12", "2027-05-19", "2027-05-26"]);
        expect(may[1]).toMatchObject({ id: april[1].id, name: "Special worship", originalWeek: "2027-04-05" });
        expect((await listServices(context, month("2027-03"))).data).toEqual([
            expect.objectContaining({ localDate: "2027-03-20", name: "Weekly worship" }),
            expect.objectContaining({ localDate: "2027-03-27", name: "Weekly worship" }),
            expect.objectContaining({ id: april[0].id, localDate: "2027-03-31", name: "Midweek worship" }),
        ]);
        expect((await listServices(context, month("2027-04"))).data).toEqual([
            expect.objectContaining({ id: april[3].id, localDate: "2027-04-21", status: "cancelled", name: "Midweek worship" }),
            expect.objectContaining({ localDate: "2027-04-28", originalWeek: "2027-04-26", name: "Midweek worship" }),
        ]);
    });

    it("re-resolves inherited hours on DST dates while preserving started Services and individual time exceptions", async () => {
        vi.setSystemTime(new Date("2027-03-01T12:00Z"));
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const series = await createServiceSeries(context, {
            name: "Early worship",
            weekday: 7,
            effectiveStartDate: "2027-03-07",
            startTime: "04:00",
            endTime: "05:00",
            endsNextDay: false,
        });
        const march = (await listServices(context, month("2027-03"))).data;
        // Individually set endTime on March 21 so a series shift past it cannot break the occurrence.
        await updateService(context, march[2].id, { endTime: "05:30" });
        // Move clock past March 7's start so March 7 is read-only.
        vi.setSystemTime(new Date("2027-03-07T10:00Z"));

        await updateServiceSeries(context, series.id, {
            effectiveDate: "2027-03-07",
            startTime: "02:15",
            endTime: "03:30",
        });
        const afterPending = (await listServices(context, month("2027-03"))).data;
        expect(afterPending[0]).toMatchObject({ id: march[0].id, startTime: "04:00", endTime: "05:00", hasStarted: true });
        expect(afterPending[1]).toMatchObject({
            id: march[1].id,
            localDate: "2027-03-14",
            startTime: "02:15",
            endTime: "03:30",
            timeStatus: "pending",
            startsAt: null,
            endsAt: new Date("2027-03-14T07:30Z"),
            pendingTimes: { start: { reason: "skipped", offsets: [] }, end: null },
        });
        expect(afterPending[2]).toMatchObject({
            id: march[2].id,
            startTime: "02:15",
            endTime: "05:30",
            exceptionFields: ["endTime"],
            timeStatus: "resolved",
        });

        // Shifting the series start past March 21's custom endTime preserves March 21's hours while applying the new name.
        await updateServiceSeries(context, series.id, {
            effectiveDate: "2027-03-14",
            name: "Morning worship",
            startTime: "06:00",
            endTime: "07:00",
        });
        const afterResolved = (await listServices(context, month("2027-03"))).data;
        expect(afterResolved[1]).toMatchObject({
            id: march[1].id,
            name: "Morning worship",
            startTime: "06:00",
            endTime: "07:00",
            timeStatus: "resolved",
            startsAt: new Date("2027-03-14T10:00Z"),
            endsAt: new Date("2027-03-14T11:00Z"),
        });
        expect(afterResolved[2]).toMatchObject({
            id: march[2].id,
            name: "Morning worship",
            startTime: "02:15",
            endTime: "05:30",
            exceptionFields: ["endTime"],
        });
    });

    it("propagates earlier edits through future revisions and enforces permissions, scope, dates and ETags", async () => {
        vi.setSystemTime(new Date("2027-03-10T12:00Z"));
        const { church, context } = await administeredChurch();
        const other = await administeredChurch();
        const series = await createServiceSeries(context, {
            name: "Sabbath worship",
            weekday: 6,
            effectiveStartDate: "2027-03-15",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
        });

        await expect(updateServiceSeries(other.context, series.id, { effectiveDate: "2027-03-15", name: "Other" })).rejects.toMatchObject({
            status: 404,
            code: "SERVICE_SERIES_NOT_FOUND",
        });
        const instance = await instanceAdministrator();
        const reader = await resolveChurchContext(instance.actor, { id: church.id });
        expect(await getServiceSeries(reader, series.id)).toEqual(series);
        await expect(updateServiceSeries(reader, series.id, { effectiveDate: "2027-03-15", name: "Denied" })).rejects.toMatchObject({
            status: 403,
        });
        await expect(updateServiceSeries(context, series.id, { effectiveDate: "2027-03-14", name: "Before start" })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_SERIES_EFFECTIVE_DATE",
        });
        await expect(updateServiceSeries(context, series.id, { effectiveDate: "2027-03-09", name: "Past" })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_SERIES_EFFECTIVE_DATE",
        });

        // Schedule a future time change in May, then rename from April; May keeps both the new name and the new time.
        const mayChange = await updateServiceSeries(
            context,
            series.id,
            { effectiveDate: "2027-05-01", startTime: "10:00", endTime: "11:00" },
            series.updatedAt,
        );
        await expect(
            updateServiceSeries(context, series.id, { effectiveDate: "2027-04-01", name: "Stale" }, series.updatedAt),
        ).rejects.toMatchObject({ status: 412 });

        const renamed = await updateServiceSeries(
            context,
            series.id,
            { effectiveDate: "2027-04-01", name: "Main worship" },
            mayChange.updatedAt,
        );
        expect(renamed).toMatchObject({
            name: "Main worship",
            startTime: "10:00",
            endTime: "11:00",
            patternEffectiveDate: "2027-05-01",
        });
        expect((await listServices(context, month("2027-03"))).data[0]).toMatchObject({ name: "Sabbath worship", startTime: "09:00" });
        expect((await listServices(context, month("2027-04"))).data[0]).toMatchObject({ name: "Main worship", startTime: "09:00" });
        expect((await listServices(context, month("2027-05"))).data[0]).toMatchObject({ name: "Main worship", startTime: "10:00" });

        const audits = (await listChurchAuditLogs(context, listAuditLogsQuery.parse({}))).data;
        expect(audits).toEqual(expect.arrayContaining([expect.objectContaining({ action: "service-series.update", entityId: series.id })]));
    });
});

describe("Pausing and resuming a Service series", () => {
    afterEach(() => vi.useRealTimers());

    it("hides series-owned occurrences during a pause, keeps exceptions and history visible, and preserves identity on resume", async () => {
        vi.setSystemTime(new Date("2027-03-20T12:00Z"));
        const { context } = await administeredChurch();
        const series = await createServiceSeries(context, {
            name: "Sabbath worship",
            weekday: 6,
            effectiveStartDate: "2027-04-01",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
        });
        const april = (await listServices(context, month("2027-04"))).data;
        const may = (await listServices(context, month("2027-05"))).data;
        expect(april.map(({ localDate }) => localDate)).toEqual(["2027-04-03", "2027-04-10", "2027-04-17", "2027-04-24"]);
        expect(may.map(({ localDate }) => localDate)).toEqual(["2027-05-01", "2027-05-08", "2027-05-15", "2027-05-22", "2027-05-29"]);

        // Make April 3 started, April 10 individually edited, April 17 cancelled, and April 24 deleted.
        vi.setSystemTime(new Date("2027-04-04T12:00Z"));
        await updateService(context, april[1].id, { name: "Guest speaker" });
        await changeServiceStatus(context, april[2].id, "cancel");
        await deleteService(context, april[3].id);

        const paused = await pauseServiceSeries(context, series.id, { pauseDate: "2027-04-05" }, series.updatedAt);
        expect(paused).toMatchObject({ pausedFrom: "2027-04-05", resumesOn: null });

        expect((await listServices(context, month("2027-04"))).data).toEqual([
            expect.objectContaining({ id: april[0].id, localDate: "2027-04-03", hasStarted: true }),
            expect.objectContaining({ id: april[1].id, localDate: "2027-04-10", name: "Guest speaker" }),
            expect.objectContaining({ id: april[2].id, localDate: "2027-04-17", status: "cancelled" }),
        ]);
        expect((await listServices(context, month("2027-05"))).data).toEqual([]);
        await expect(getService(context, may[0].id)).rejects.toMatchObject({ status: 404, code: "SERVICE_NOT_FOUND" });
        expect((await listServices(context, month("2027-06"))).data).toEqual([]);

        // Passing May 1 while paused keeps May 1 hidden instead of surfacing it as history.
        vi.setSystemTime(new Date("2027-05-02T12:00Z"));
        expect((await listServices(context, month("2027-05"))).data).toEqual([]);

        const resumed = await resumeServiceSeries(context, series.id, { resumeDate: "2027-05-15" }, paused.updatedAt);
        expect(resumed).toMatchObject({ pausedFrom: "2027-04-05", resumesOn: "2027-05-15" });
        expect((await listServices(context, month("2027-04"))).data.map(({ id }) => id)).toEqual([april[0].id, april[1].id, april[2].id]);
        expect((await listServices(context, month("2027-05"))).data.map(({ id, localDate }) => ({ id, localDate }))).toEqual([
            { id: may[2].id, localDate: "2027-05-15" },
            { id: may[3].id, localDate: "2027-05-22" },
            { id: may[4].id, localDate: "2027-05-29" },
        ]);
        expect((await listServices(context, month("2027-06"))).data.map(({ localDate }) => localDate)).toEqual([
            "2027-06-05",
            "2027-06-12",
            "2027-06-19",
            "2027-06-26",
        ]);
    });

    it("supports bounded breaks across month boundaries, series edits while paused, cancelling a pause and later breaks", async () => {
        vi.setSystemTime(new Date("2027-04-01T12:00Z"));
        const { context } = await administeredChurch();
        const series = await createServiceSeries(context, {
            name: "Weekly worship",
            weekday: 6,
            effectiveStartDate: "2027-04-01",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
        });
        const mayBefore = (await listServices(context, month("2027-05"))).data;

        const paused = await pauseServiceSeries(context, series.id, { pauseDate: "2027-05-01", resumeDate: "2027-06-01" });
        expect(paused).toMatchObject({ pausedFrom: "2027-05-01", resumesOn: "2027-06-01" });
        expect((await listServices(context, month("2027-04"))).data).toHaveLength(4);
        expect((await listServices(context, month("2027-05"))).data).toEqual([]);
        expect((await listServices(context, month("2027-06"))).data).toHaveLength(4);

        // Edit the series while paused, then move the restart date earlier: restored rows carry the new pattern and same IDs.
        const edited = await updateServiceSeries(context, series.id, { effectiveDate: "2027-05-01", name: "Winter worship" });
        const earlier = await resumeServiceSeries(context, series.id, { resumeDate: "2027-05-15" }, edited.updatedAt);
        expect(earlier).toMatchObject({ pausedFrom: "2027-05-01", resumesOn: "2027-05-15" });
        expect((await listServices(context, month("2027-05"))).data.map(({ id, name, localDate }) => ({ id, name, localDate }))).toEqual([
            { id: mayBefore[2].id, name: "Winter worship", localDate: "2027-05-15" },
            { id: mayBefore[3].id, name: "Winter worship", localDate: "2027-05-22" },
            { id: mayBefore[4].id, name: "Winter worship", localDate: "2027-05-29" },
        ]);

        // Resuming on the exact pause date clears a scheduled pause.
        const cleared = await resumeServiceSeries(context, series.id, { resumeDate: "2027-05-01" }, earlier.updatedAt);
        expect(cleared).toMatchObject({ pausedFrom: null, resumesOn: null });
        expect((await listServices(context, month("2027-05"))).data.map(({ id }) => id)).toEqual(mayBefore.map(({ id }) => id));

        // After a completed break, the series is active again and can be paused for a later season.
        await pauseServiceSeries(context, series.id, { pauseDate: "2027-05-01", resumeDate: "2027-06-01" });
        vi.setSystemTime(new Date("2027-06-02T12:00Z"));
        expect(await getServiceSeries(context, series.id)).toMatchObject({ pausedFrom: null, resumesOn: null });
        const julyBreak = await pauseServiceSeries(context, series.id, { pauseDate: "2027-07-01" });
        expect(julyBreak).toMatchObject({ pausedFrom: "2027-07-01", resumesOn: null });
    });

    it("enforces permissions, Church isolation, date validation, conflict states, ETags and auditing", async () => {
        vi.setSystemTime(new Date("2027-04-10T12:00Z"));
        const { church, context } = await administeredChurch();
        const other = await administeredChurch();
        const series = await createServiceSeries(context, {
            name: "Weekly worship",
            weekday: 6,
            effectiveStartDate: "2027-04-15",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
        });
        const instance = await instanceAdministrator();
        const reader = await resolveChurchContext(instance.actor, { id: church.id });

        await expect(pauseServiceSeries(reader, series.id, { pauseDate: "2027-04-15" })).rejects.toMatchObject({ status: 403 });
        await expect(pauseServiceSeries(other.context, series.id, { pauseDate: "2027-04-15" })).rejects.toMatchObject({ status: 404 });
        await expect(pauseServiceSeries(context, series.id, { pauseDate: "2027-04-14" })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_SERIES_PAUSE_DATE",
        });
        await expect(pauseServiceSeries(context, series.id, { pauseDate: "2027-04-20", resumeDate: "2027-04-20" })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_SERIES_PAUSE_RESUME_DATE",
        });
        await expect(resumeServiceSeries(context, series.id, { resumeDate: "2027-04-20" })).rejects.toMatchObject({
            status: 409,
            code: "SERVICE_SERIES_NOT_PAUSED",
        });

        const paused = await pauseServiceSeries(context, series.id, { pauseDate: "2027-04-20" }, series.updatedAt);
        await expect(pauseServiceSeries(context, series.id, { pauseDate: "2027-05-01" })).rejects.toMatchObject({
            status: 409,
            code: "SERVICE_SERIES_ALREADY_PAUSED",
        });
        await expect(resumeServiceSeries(context, series.id, { resumeDate: "2027-04-19" })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_SERIES_RESUME_DATE",
        });
        await expect(resumeServiceSeries(context, series.id, { resumeDate: "2027-05-01" }, series.updatedAt)).rejects.toMatchObject({
            status: 412,
        });
        await resumeServiceSeries(context, series.id, { resumeDate: "2027-05-01" }, paused.updatedAt);
        await expect(pauseServiceSeries(context, series.id, { pauseDate: "2027-06-01" })).rejects.toMatchObject({
            status: 409,
            code: "SERVICE_SERIES_ALREADY_PAUSED",
        });

        const audits = (await listChurchAuditLogs(context, listAuditLogsQuery.parse({}))).data;
        expect(audits.filter(({ entityId }) => entityId === series.id).map(({ action }) => action)).toEqual(
            expect.arrayContaining(["service-series.pause", "service-series.resume"]),
        );
    });
});

describe("Planning Ministries, Positions and coverage", () => {
    afterEach(() => vi.useRealTimers());

    it("plans zero or more Ministries, suggests selectable Positions and enforces Church and Position rules", async () => {
        const { context } = await administeredChurch({ timeZone: "America/Sao_Paulo" });
        const other = await administeredChurch({ timeZone: "America/Sao_Paulo" });

        const welcome = await createMinistry(context, { name: "Welcome", icon: "door-open", description: null });
        const sound = await createMinistry(context, { name: "Sound", icon: "audio-lines", description: null });
        const deletedMinistry = await createMinistry(context, { name: "Temporary", icon: "users", description: null });
        await deleteMinistry(context, deletedMinistry.id);
        const otherMinistry = await createMinistry(other.context, { name: "Music", icon: "music", description: null });

        const projection = await createPosition(context, sound.id, { name: "Projection", defaultCoverage: 2 });
        const mixer = await createPosition(context, sound.id, { name: "Mixer", defaultCoverage: 1 });
        const archived = await createPosition(context, sound.id, { name: "Lights", defaultCoverage: 1 });
        await archivePosition(context, sound.id, archived.id, archived.updatedAt);

        const options = await listSelectableServiceMinistries(context);
        expect(options).toEqual([
            expect.objectContaining({
                ministryId: sound.id,
                name: "Sound",
                positions: [
                    { positionId: mixer.id, name: "Mixer", implicit: false, defaultCoverage: 1 },
                    { positionId: projection.id, name: "Projection", implicit: false, defaultCoverage: 2 },
                ],
            }),
            expect.objectContaining({
                ministryId: welcome.id,
                name: "Welcome",
                positions: [{ positionId: `implicit:${welcome.id}`, name: null, implicit: true, defaultCoverage: 1 }],
            }),
        ]);

        const empty = await createService(context, {
            name: "Prayer vigil",
            localDate: "2027-08-05",
            startTime: "19:30",
            endTime: "21:00",
            endsNextDay: false,
            ministries: [],
        });
        expect(empty.ministries).toEqual([]);

        const planned = await createService(context, {
            name: "Youth worship",
            localDate: "2027-08-07",
            startTime: "17:00",
            endTime: "18:30",
            endsNextDay: false,
            ministries: [
                { ministryId: welcome.id, positions: [{ positionId: `implicit:${welcome.id}` }] },
                { ministryId: sound.id, positions: [{ positionId: projection.id, coverageOverride: 4 }] },
            ],
        });

        expect(planned.ministries).toEqual([
            expect.objectContaining({
                ministryId: sound.id,
                name: "Sound",
                positions: [
                    {
                        positionId: projection.id,
                        name: "Projection",
                        implicit: false,
                        archived: false,
                        needsReview: false,
                        defaultCoverage: 2,
                        coverageOverride: 4,
                        coverage: 4,
                        coverageSource: "service",
                    },
                ],
            }),
            expect.objectContaining({
                ministryId: welcome.id,
                name: "Welcome",
                positions: [
                    {
                        positionId: `implicit:${welcome.id}`,
                        name: null,
                        implicit: true,
                        archived: false,
                        needsReview: false,
                        defaultCoverage: 1,
                        coverageOverride: null,
                        coverage: 1,
                        coverageSource: "position",
                    },
                ],
            }),
        ]);

        // Cross-Church, deleted, archived, mismatched and superseded Position choices are rejected.
        await expect(
            createService(context, {
                ...overnight,
                ministries: [{ ministryId: otherMinistry.id, positions: [{ positionId: `implicit:${otherMinistry.id}` }] }],
            }),
        ).rejects.toMatchObject({ status: 400, code: "SERVICE_PLAN_MINISTRY_INVALID" });

        await expect(
            createService(context, {
                ...overnight,
                ministries: [{ ministryId: deletedMinistry.id, positions: [{ positionId: `implicit:${deletedMinistry.id}` }] }],
            }),
        ).rejects.toMatchObject({ status: 400, code: "SERVICE_PLAN_MINISTRY_INVALID" });

        await expect(
            createService(context, {
                ...overnight,
                ministries: [{ ministryId: sound.id, positions: [{ positionId: archived.id }] }],
            }),
        ).rejects.toMatchObject({ status: 400, code: "SERVICE_PLAN_POSITION_INVALID" });

        await expect(
            createService(context, {
                ...overnight,
                ministries: [{ ministryId: sound.id, positions: [{ positionId: `implicit:${sound.id}` }] }],
            }),
        ).rejects.toMatchObject({ status: 400, code: "SERVICE_PLAN_POSITION_INVALID" });

        await expect(
            createService(context, {
                ...overnight,
                ministries: [{ ministryId: welcome.id, positions: [{ positionId: projection.id }] }],
            }),
        ).rejects.toMatchObject({ status: 400, code: "SERVICE_PLAN_POSITION_INVALID" });

        // Removing a Ministry and resetting an override updates the Service plan.
        const updated = await updateService(
            context,
            planned.id,
            {
                ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id, coverageOverride: null }] }],
            },
            planned.updatedAt,
        );
        expect(updated.ministries).toEqual([
            expect.objectContaining({
                ministryId: sound.id,
                positions: [
                    expect.objectContaining({
                        positionId: projection.id,
                        coverageOverride: null,
                        coverage: 2,
                        coverageSource: "position",
                    }),
                ],
            }),
        ]);
    });

    it("propagates coverage precedence from Position default to series override to Service override and respects effective dates", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2027-05-01T12:00:00Z"));
        const { context } = await administeredChurch({ timeZone: "UTC" });

        const sound = await createMinistry(context, { name: "Sound", icon: "audio-lines", description: null });
        const welcome = await createMinistry(context, { name: "Welcome", icon: "door-open", description: null });
        const projection = await createPosition(context, sound.id, { name: "Projection", defaultCoverage: 2 });
        const mixer = await createPosition(context, sound.id, { name: "Mixer", defaultCoverage: 1 });

        const series = await createServiceSeries(context, {
            name: "Sabbath worship",
            weekday: 6,
            effectiveStartDate: "2027-05-01",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [
                {
                    ministryId: sound.id,
                    positions: [{ positionId: projection.id }, { positionId: mixer.id, coverageOverride: 3 }],
                },
            ],
        });

        expect(series.ministries).toEqual([
            expect.objectContaining({
                ministryId: sound.id,
                positions: [
                    expect.objectContaining({
                        positionId: mixer.id,
                        defaultCoverage: 1,
                        coverageOverride: 3,
                        coverage: 3,
                        coverageSource: "series",
                    }),
                    expect.objectContaining({
                        positionId: projection.id,
                        defaultCoverage: 2,
                        coverageOverride: null,
                        coverage: 2,
                        coverageSource: "position",
                    }),
                ],
            }),
        ]);

        // Materialise May (May 1 09:00 already started at 12:00; May 8, 15, 22, 29 are future).
        const may = await listServices(context, month("2027-05"));
        const [may8, may15, may22, may29] = may.data;
        expect(may.data.map((s) => s.localDate)).toEqual(["2027-05-08", "2027-05-15", "2027-05-22", "2027-05-29"]);
        expect(may8.ministries[0].positions).toEqual([
            expect.objectContaining({ positionId: mixer.id, coverage: 3, coverageOverride: null, coverageSource: "series" }),
            expect.objectContaining({ positionId: projection.id, coverage: 2, coverageOverride: null, coverageSource: "position" }),
        ]);

        // Override May 15's plan individually (Service override on Mixer = 5, drop Projection).
        const may15Override = await updateService(
            context,
            may15.id,
            {
                ministries: [{ ministryId: sound.id, positions: [{ positionId: mixer.id, coverageOverride: 5 }] }],
            },
            may15.updatedAt,
        );
        expect(may15Override.exceptionFields).toEqual(["ministries"]);
        expect(may15Override.ministries[0].positions).toEqual([
            expect.objectContaining({ positionId: mixer.id, coverage: 5, coverageOverride: 5, coverageSource: "service" }),
        ]);

        // Reverting a Service override back to null falls back to the series override (3).
        const may15Inherited = await updateService(
            context,
            may15Override.id,
            {
                ministries: [{ ministryId: sound.id, positions: [{ positionId: mixer.id, coverageOverride: null }] }],
            },
            may15Override.updatedAt,
        );
        expect(may15Inherited.ministries[0].positions).toEqual([
            expect.objectContaining({ positionId: mixer.id, coverage: 3, coverageOverride: null, coverageSource: "series" }),
        ]);

        // Give May 22 a name-only exception (not ministries) so it still inherits series plan edits.
        await updateService(context, may22.id, { name: "Special Sabbath" }, may22.updatedAt);

        // Effective-dated series edit from May 15 adds Welcome and changes Mixer series override to 4.
        const updatedSeries = await updateServiceSeries(
            context,
            series.id,
            {
                effectiveDate: "2027-05-15",
                ministries: [
                    { ministryId: sound.id, positions: [{ positionId: mixer.id, coverageOverride: 4 }] },
                    { ministryId: welcome.id, positions: [{ positionId: `implicit:${welcome.id}` }] },
                ],
            },
            series.updatedAt,
        );
        expect(updatedSeries.ministries.map((m) => m.ministryId)).toEqual([sound.id, welcome.id]);

        // May 8 (before effective date) keeps the original plan.
        const may8After = await getService(context, may8.id);
        expect(may8After.ministries).toHaveLength(1);
        expect(may8After.ministries[0].positions.map((p) => [p.positionId, p.coverage, p.coverageSource])).toEqual([
            [mixer.id, 3, "series"],
            [projection.id, 2, "position"],
        ]);

        // May 15 keeps its individual selection, while Mixer still inherits the series target.
        const may15After = await getService(context, may15.id);
        expect(may15After.ministries.map((m) => m.ministryId)).toEqual([sound.id]);
        expect(may15After.ministries[0].positions).toEqual([
            expect.objectContaining({ positionId: mixer.id, coverage: 4, coverageSource: "series" }),
        ]);

        // May 22 (name exception only) and May 29 inherit the updated series plan!
        for (const id of [may22.id, may29.id]) {
            const occ = await getService(context, id);
            expect(occ.ministries.map((m) => m.ministryId)).toEqual([sound.id, welcome.id]);
            expect(occ.ministries[0].positions).toEqual([
                expect.objectContaining({ positionId: mixer.id, coverage: 4, coverageOverride: null, coverageSource: "series" }),
            ]);
            expect(occ.ministries[1].positions).toEqual([
                expect.objectContaining({
                    positionId: `implicit:${welcome.id}`,
                    coverage: 1,
                    coverageOverride: null,
                    coverageSource: "position",
                }),
            ]);
        }

        // Unmaterialised June occurrences receive the revised series plan.
        const june = await listServices(context, month("2027-06"));
        expect(june.data[0].ministries.map((m) => m.ministryId)).toEqual([sound.id, welcome.id]);

        // Editing only the series name from May 22 preserves the ministries plan on May 22+ and keeps May 15's plan exception.
        const renamedSeries = await updateServiceSeries(
            context,
            updatedSeries.id,
            { effectiveDate: "2027-05-22", name: "Morning worship" },
            updatedSeries.updatedAt,
        );
        expect(renamedSeries.ministries.map((m) => m.ministryId)).toEqual([sound.id, welcome.id]);
        expect((await getService(context, may29.id)).ministries.map((m) => m.ministryId)).toEqual([sound.id, welcome.id]);

        // Pausing from May 15 hides May 29 (series-owned) while keeping May 15 (ministries exception) visible.
        const paused = await pauseServiceSeries(context, renamedSeries.id, { pauseDate: "2027-05-15" }, renamedSeries.updatedAt);
        const duringPause = await listServices(context, month("2027-05"));
        expect(duringPause.data.map((s) => s.localDate)).toEqual(["2027-05-08", "2027-05-15", "2027-05-22"]);

        // Resuming from May 29 restores May 29 with its series plan intact.
        await resumeServiceSeries(context, paused.id, { resumeDate: "2027-05-29" }, paused.updatedAt);
        const restored = await getService(context, may29.id);
        expect(restored.ministries.map((m) => m.ministryId)).toEqual([sound.id, welcome.id]);
    });
});

describe("Reviewing plans after Position changes", () => {
    afterEach(() => vi.useRealTimers());

    it("marks superseded implicit and archived explicit selections for review, preserves history and supports resolution", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2027-06-01T12:00:00Z"));
        const { context } = await administeredChurch({ timeZone: "UTC" });

        const welcome = await createMinistry(context, { name: "Welcome", icon: "door-open", description: null });
        const music = await createMinistry(context, { name: "Music", icon: "music", description: null });
        const implicitWelcome = `implicit:${welcome.id}`;

        // A future Service, a soon-to-be-past Service, and a weekly series all select Welcome's implicit Position.
        const soonPast = await createService(context, {
            name: "Early June service",
            localDate: "2027-06-02",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: welcome.id, positions: [{ positionId: implicitWelcome }] }],
        });
        const futureService = await createService(context, {
            name: "Mid June service",
            localDate: "2027-06-15",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [
                { ministryId: welcome.id, positions: [{ positionId: implicitWelcome }] },
                { ministryId: music.id, positions: [{ positionId: `implicit:${music.id}` }] },
            ],
        });
        const series = await createServiceSeries(context, {
            name: "Sabbath worship",
            weekday: 6,
            effectiveStartDate: "2027-06-01",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: welcome.id, positions: [{ positionId: implicitWelcome }] }],
        });
        const june = await listServices(context, month("2027-06"));
        const june12 = june.data.find((s) => s.localDate === "2027-06-12")!;
        expect(june12.planStatus).toBe("ready");

        // Advance time so soonPast has started, while futureService and june12 remain future.
        vi.setSystemTime(new Date("2027-06-03T12:00:00Z"));

        // Creating the first explicit Position supersedes Welcome's implicit Position.
        const greeter = await createPosition(context, welcome.id, { name: "Greeter", defaultCoverage: 2 });
        // Creating a second explicit Position does NOT auto-add it to existing Services or series.
        const usher = await createPosition(context, welcome.id, { name: "Usher", defaultCoverage: 1 });

        // Started Service preserves historical implicit Position with no review flag.
        const pastAfter = await getService(context, soonPast.id);
        expect(pastAfter.planStatus).toBe("ready");
        expect(pastAfter.ministries[0].needsReview).toBe(false);
        expect(pastAfter.ministries[0].positions).toEqual([
            expect.objectContaining({ positionId: implicitWelcome, implicit: true, needsReview: false }),
        ]);

        // Future Service, series and materialized occurrence are marked for review; new Positions are NOT auto-added.
        const futureAfter = await getService(context, futureService.id);
        expect(futureAfter.planStatus).toBe("needsReview");
        const welcomePlan = futureAfter.ministries.find((m) => m.ministryId === welcome.id)!;
        expect(welcomePlan.needsReview).toBe(true);
        expect(welcomePlan.positions).toEqual([
            expect.objectContaining({ positionId: implicitWelcome, implicit: true, needsReview: true }),
        ]);

        const seriesAfter = await getServiceSeries(context, series.id);
        expect(seriesAfter.planStatus).toBe("needsReview");
        expect(seriesAfter.ministries[0].positions).toEqual([
            expect.objectContaining({ positionId: implicitWelcome, implicit: true, needsReview: true }),
        ]);

        const june12After = await getService(context, june12.id);
        expect(june12After.planStatus).toBe("needsReview");
        expect(june12After.ministries[0].positions[0].needsReview).toBe(true);

        // Editing another Ministry on futureService while keeping Welcome's flagged Position preserves needsReview on Welcome.
        const keptFlagged = await updateService(
            context,
            futureAfter.id,
            {
                ministries: [{ ministryId: welcome.id, positions: [{ positionId: implicitWelcome }] }],
            },
            futureAfter.updatedAt,
        );
        expect(keptFlagged.planStatus).toBe("needsReview");
        expect(keptFlagged.ministries[0].positions[0].needsReview).toBe(true);

        // Replacing Welcome's superseded implicit Position with Greeter & Usher resolves the review on futureService.
        const resolvedFuture = await updateService(
            context,
            keptFlagged.id,
            {
                ministries: [
                    {
                        ministryId: welcome.id,
                        positions: [{ positionId: greeter.id }, { positionId: usher.id }],
                    },
                ],
            },
            keptFlagged.updatedAt,
        );
        expect(resolvedFuture.planStatus).toBe("ready");
        expect(resolvedFuture.ministries[0].needsReview).toBe(false);

        // Archiving Greeter marks futureService's Greeter selection for review while keeping Usher ready.
        const archivedGreeter = await archivePosition(context, welcome.id, greeter.id, greeter.updatedAt);
        expect(archivedGreeter.archivedAt).toBeInstanceOf(Date);
        const afterArchive = await getService(context, resolvedFuture.id);
        expect(afterArchive.planStatus).toBe("needsReview");
        expect(afterArchive.ministries[0].positions).toEqual([
            expect.objectContaining({ positionId: greeter.id, name: "Greeter", archived: true, needsReview: true }),
            expect.objectContaining({ positionId: usher.id, name: "Usher", archived: false, needsReview: false }),
        ]);

        // Removing the archived Position while keeping Usher resolves the review.
        const removedArchived = await updateService(
            context,
            afterArchive.id,
            {
                ministries: [{ ministryId: welcome.id, positions: [{ positionId: usher.id }] }],
            },
            afterArchive.updatedAt,
        );
        expect(removedArchived.planStatus).toBe("ready");

        // Archiving the LAST explicit Position (Usher) makes Welcome's implicit Position available again:
        // - removedArchived (which selected Usher) is now flagged for review
        // - series & june12 (which still held Welcome's implicit Position) are cleared back to ready!
        await archivePosition(context, welcome.id, usher.id, usher.updatedAt);
        expect((await getService(context, removedArchived.id)).planStatus).toBe("needsReview");
        expect((await getServiceSeries(context, series.id)).planStatus).toBe("ready");
        expect((await getService(context, june12.id)).planStatus).toBe("ready");
    });

    it("shows an earlier future pattern that still needs review when a later revision removes its Position", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2027-07-01T12:00:00Z"));
        const { context } = await administeredChurch({ timeZone: "UTC" });
        const ministry = await createMinistry(context, { name: "Sound", icon: "audio-lines", description: null });
        const projection = await createPosition(context, ministry.id, { name: "Projection", defaultCoverage: 2 });
        const series = await createServiceSeries(context, {
            name: "Sabbath worship",
            weekday: 6,
            effectiveStartDate: "2027-07-01",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: ministry.id, positions: [{ positionId: projection.id }] }],
        });
        await updateServiceSeries(context, series.id, { effectiveDate: "2027-08-01", ministries: [] });
        await archivePosition(context, ministry.id, projection.id, projection.updatedAt);

        const pending = await getServiceSeries(context, series.id);
        expect(pending.planStatus).toBe("needsReview");
        expect(pending.ministries).toEqual([]);
        expect(pending.patterns).toMatchObject([
            {
                effectiveDate: "2027-07-01",
                ministries: [{ positions: [{ positionId: projection.id, needsReview: true }] }],
            },
            { effectiveDate: "2027-08-01", ministries: [] },
        ]);

        const resolved = await updateServiceSeries(context, pending.id, { effectiveDate: "2027-07-01", ministries: [] }, pending.updatedAt);
        expect(resolved.planStatus).toBe("ready");
    });

    it("updates inherited default targets on eligible future plans while keeping explicit overrides and history", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2027-07-01T12:00:00Z"));
        const { context } = await administeredChurch({ timeZone: "UTC" });

        const sound = await createMinistry(context, { name: "Sound", icon: "audio-lines", description: null });
        const projection = await createPosition(context, sound.id, { name: "Projection", defaultCoverage: 2 });

        // Past-to-be Service inheriting Position default (2).
        const soonPast = await createService(context, {
            name: "Early July",
            localDate: "2027-07-02",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id }] }],
        });
        // Future one-off Service inheriting Position default (2).
        const inheritedOneOff = await createService(context, {
            name: "Mid July inherited",
            localDate: "2027-07-15",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id }] }],
        });
        // Future one-off Service with explicit Service override (5).
        const overriddenOneOff = await createService(context, {
            name: "Mid July custom",
            localDate: "2027-07-16",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id, coverageOverride: 5 }] }],
        });
        // Series inheriting Position default (2) and series with explicit series override (4).
        const inheritedSeries = await createServiceSeries(context, {
            name: "Sabbath inherited",
            weekday: 6,
            effectiveStartDate: "2027-07-01",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id }] }],
        });
        const overriddenSeries = await createServiceSeries(context, {
            name: "Wednesday custom",
            weekday: 3,
            effectiveStartDate: "2027-07-01",
            startTime: "19:00",
            endTime: "20:30",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id, coverageOverride: 4 }] }],
        });

        const july = await listServices(context, month("2027-07"));
        const inheritedOcc = july.data.find((s) => s.seriesId === inheritedSeries.id && s.localDate === "2027-07-17")!;
        const overriddenOcc = july.data.find((s) => s.seriesId === overriddenSeries.id && s.localDate === "2027-07-14")!;

        // Advance time so soonPast has started.
        vi.setSystemTime(new Date("2027-07-03T12:00:00Z"));

        // Change Projection's defaultCoverage from 2 -> 3.
        await updatePosition(context, sound.id, projection.id, { defaultCoverage: 3 }, projection.updatedAt);

        // Started Service retains historical coverage (2).
        expect((await getService(context, soonPast.id)).ministries[0].positions[0]).toMatchObject({
            coverage: 2,
            coverageSource: "position",
        });
        // Future inherited one-off, inherited series and inherited occurrence follow the new default (3).
        expect((await getService(context, inheritedOneOff.id)).ministries[0].positions[0]).toMatchObject({
            defaultCoverage: 3,
            coverage: 3,
            coverageSource: "position",
        });
        expect((await getServiceSeries(context, inheritedSeries.id)).ministries[0].positions[0]).toMatchObject({
            defaultCoverage: 3,
            coverage: 3,
            coverageSource: "position",
        });
        expect((await getService(context, inheritedOcc.id)).ministries[0].positions[0]).toMatchObject({
            defaultCoverage: 3,
            coverage: 3,
            coverageSource: "position",
        });
        // Explicit Service override (5) and explicit series override (4) are kept intact.
        expect((await getService(context, overriddenOneOff.id)).ministries[0].positions[0]).toMatchObject({
            defaultCoverage: 3,
            coverageOverride: 5,
            coverage: 5,
            coverageSource: "service",
        });
        expect((await getServiceSeries(context, overriddenSeries.id)).ministries[0].positions[0]).toMatchObject({
            defaultCoverage: 3,
            coverageOverride: 4,
            coverage: 4,
            coverageSource: "series",
        });
        expect((await getService(context, overriddenOcc.id)).ministries[0].positions[0]).toMatchObject({
            defaultCoverage: 3,
            coverageOverride: null,
            coverage: 4,
            coverageSource: "series",
        });
    });
});

describe("Protecting Ministry deletion when Services still need it", () => {
    afterEach(() => vi.useRealTimers());

    it("blocks deletion with named future Service and active series references, allows deletion once cleared and keeps history", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2027-08-01T12:00:00Z"));
        const { context } = await administeredChurch({ timeZone: "UTC" });

        const sound = await createMinistry(context, { name: "Sound", icon: "audio-lines", description: null });
        const welcome = await createMinistry(context, { name: "Welcome", icon: "door-open", description: null });
        const implicitSound = `implicit:${sound.id}`;

        // A soon-to-be-past Service, a future one-off Service, a cancelled future Service, and a weekly series.
        const pastService = await createService(context, {
            name: "August opening",
            localDate: "2027-08-02",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitSound }] }],
        });
        const futureService = await createService(context, {
            name: "Youth night",
            localDate: "2027-08-15",
            startTime: "18:00",
            endTime: "20:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitSound }] }],
        });
        const cancelledService = await createService(context, {
            name: "Cancelled vigil",
            localDate: "2027-08-18",
            startTime: "19:00",
            endTime: "20:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitSound }] }],
        });
        await changeServiceStatus(context, cancelledService.id, "cancel", cancelledService.updatedAt);

        const series = await createServiceSeries(context, {
            name: "Sabbath worship",
            weekday: 6,
            effectiveStartDate: "2027-08-01",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitSound }] }],
        });

        // Advance time so pastService has started while futureService and cancelledService remain future.
        vi.setSystemTime(new Date("2027-08-03T12:00:00Z"));

        // Deletion is blocked and names both future Services and the active series (never the started Service).
        await expect(deleteMinistry(context, sound.id)).rejects.toMatchObject({
            status: 409,
            code: "MINISTRY_IN_USE",
            details: {
                services: [
                    expect.objectContaining({ id: futureService.id, name: "Youth night", localDate: "2027-08-15" }),
                    expect.objectContaining({ id: cancelledService.id, name: "Cancelled vigil", localDate: "2027-08-18" }),
                ],
                series: [expect.objectContaining({ id: series.id, name: "Sabbath worship", weekday: 6 })],
                totalServices: 2,
                totalSeries: 1,
            },
        });

        // Clear all future references: remove Sound from futureService, delete cancelledService, and remove Sound from the series.
        await updateService(context, futureService.id, { ministries: [] }, futureService.updatedAt);
        const latestCancelled = await getService(context, cancelledService.id);
        await deleteService(context, latestCancelled.id, latestCancelled.updatedAt);
        await updateServiceSeries(
            context,
            series.id,
            {
                effectiveDate: "2027-08-03",
                ministries: [{ ministryId: welcome.id, positions: [{ positionId: `implicit:${welcome.id}` }] }],
            },
            series.updatedAt,
        );

        // Now deletion succeeds, is audited, and pastService still shows Sound for history.
        await deleteMinistry(context, sound.id);
        const history = await getService(context, pastService.id);
        expect(history.ministries).toEqual([
            expect.objectContaining({
                ministryId: sound.id,
                name: "Sound",
                positions: [expect.objectContaining({ positionId: implicitSound, implicit: true })],
            }),
        ]);
        const audits = (await listChurchAuditLogs(context, listAuditLogsQuery.parse({}))).data;
        expect(audits).toEqual(expect.arrayContaining([expect.objectContaining({ action: "ministry.delete", entityId: sound.id })]));
    });

    it("blocks deletion when moving the weekday leaves the previous pattern in effect for one more week", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2027-09-01T12:00:00Z"));
        const { context } = await administeredChurch({ timeZone: "UTC" });
        const ministry = await createMinistry(context, { name: "Music", icon: "music", description: null });
        const series = await createServiceSeries(context, {
            name: "Sunday worship",
            weekday: 7,
            effectiveStartDate: "2027-09-01",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: ministry.id, positions: [{ positionId: `implicit:${ministry.id}` }] }],
        });
        await updateServiceSeries(context, series.id, {
            effectiveDate: "2027-09-02",
            weekday: 2,
            ministries: [],
        });

        await expect(deleteMinistry(context, ministry.id)).rejects.toMatchObject({
            code: "MINISTRY_IN_USE",
            details: { series: [expect.objectContaining({ id: series.id, weekday: 7 })] },
        });
        const { data } = await listServices(context, month("2027-09"));
        const sunday = data.find(({ localDate }) => localDate === "2027-09-05")!;
        await deleteService(context, sunday.id);
        await deleteMinistry(context, ministry.id);
    });

    it("does not block on an indefinitely paused series and prevents concurrent planning from referencing a deleted Ministry", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2027-09-01T12:00:00Z"));
        const { context } = await administeredChurch({ timeZone: "UTC" });

        const music = await createMinistry(context, { name: "Music", icon: "music", description: null });
        const implicitMusic = `implicit:${music.id}`;

        const pausedSeries = await createServiceSeries(context, {
            name: "Wednesday worship",
            weekday: 3,
            effectiveStartDate: "2027-09-01",
            startTime: "19:30",
            endTime: "21:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: implicitMusic }] }],
        });
        // Bounded pause STILL blocks because the series will resume and generate future Services.
        const bounded = await pauseServiceSeries(
            context,
            pausedSeries.id,
            { pauseDate: "2027-09-01", resumeDate: "2027-10-01" },
            pausedSeries.updatedAt,
        );
        await expect(deleteMinistry(context, music.id)).rejects.toMatchObject({ status: 409, code: "MINISTRY_IN_USE" });

        // Cancel the bounded pause and apply an open-ended pause starting today: series can no longer generate Services.
        const resumed = await resumeServiceSeries(context, bounded.id, { resumeDate: "2027-09-01" }, bounded.updatedAt);
        const indefinite = await pauseServiceSeries(context, resumed.id, { pauseDate: "2027-09-01" }, resumed.updatedAt);

        await deleteMinistry(context, music.id);

        // Resuming the series later leaves no active plan expecting the deleted Ministry.
        await expect(resumeServiceSeries(context, indefinite.id, { resumeDate: "2027-09-08" }, indefinite.updatedAt)).rejects.toMatchObject(
            {
                status: 412,
            },
        );
        const current = await getServiceSeries(context, indefinite.id);
        const restarted = await resumeServiceSeries(context, current.id, { resumeDate: "2027-09-08" }, current.updatedAt);
        expect(restarted.ministries).toEqual([]);

        // Concurrent planning and deletion serialize so at most one succeeds.
        vi.useRealTimers();
        const raceMinistry = await createMinistry(context, { name: "Media", icon: "video", description: null });
        const [delResult, planResult] = await Promise.allSettled([
            deleteMinistry(context, raceMinistry.id),
            createService(context, {
                name: "Race service",
                localDate: "2027-11-10",
                startTime: "19:00",
                endTime: "20:00",
                endsNextDay: false,
                ministries: [{ ministryId: raceMinistry.id, positions: [{ positionId: `implicit:${raceMinistry.id}` }] }],
            }),
        ]);
        const succeeded = [delResult, planResult].filter((r) => r.status === "fulfilled");
        const rejected = [delResult, planResult].filter((r): r is PromiseRejectedResult => r.status === "rejected");
        expect(succeeded).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].reason).toMatchObject({
            code: delResult.status === "fulfilled" ? "SERVICE_PLAN_MINISTRY_INVALID" : "MINISTRY_IN_USE",
        });
    });
});

describe("Changing the Church time zone", () => {
    afterEach(() => vi.useRealTimers());

    it("moves only future inherited hours to the new zone and flags endpoints that need review", async () => {
        vi.setSystemTime(new Date("2027-03-01T12:00Z"));
        const { church, context } = await administeredChurch({ timeZone: "UTC" });
        const series = await createServiceSeries(context, {
            name: "Sunday worship",
            weekday: 7,
            effectiveStartDate: "2027-03-01",
            startTime: "02:15",
            endTime: "04:00",
            endsNextDay: false,
        });
        const {
            data: [past, pending, moved, renamed],
        } = await listServices(context, month("2027-03"));
        const exception = await updateService(context, moved.id, { startTime: "03:30" });
        await updateService(context, renamed.id, { name: "Special Sunday worship" });
        const oneOff = await createService(context, {
            name: "Vigil",
            localDate: "2027-03-20",
            startTime: "23:00",
            endTime: "01:00",
            endsNextDay: true,
        });

        vi.setSystemTime(new Date("2027-03-08T12:00Z"));
        const savedChurch = await updateChurch(context.actor, church.id, { timeZone: "America/New_York" }, church.updatedAt);
        expect(savedChurch.timeZone).toBe("America/New_York");

        // An already-resolved context may still carry the previous setting.
        const flagged = await getService(context, pending.id);
        expect(flagged).toMatchObject({
            timeZone: "America/New_York",
            localDate: "2027-03-14",
            startTime: "02:15",
            endTime: "04:00",
            startsAt: null,
            endsAt: new Date("2027-03-14T08:00Z"),
            pendingTimes: { start: { reason: "skipped", offsets: [] }, end: null },
        });
        expect(flagged.updatedAt).not.toEqual(pending.updatedAt);
        await expect(getService(context, past.id)).resolves.toMatchObject({ timeZone: "UTC", startsAt: past.startsAt });
        await expect(getService(context, moved.id)).resolves.toEqual(exception);
        await expect(getService(context, oneOff.id)).resolves.toEqual(oneOff);
        await expect(getService(context, renamed.id)).resolves.toMatchObject({
            name: "Special Sunday worship",
            timeZone: "America/New_York",
            startsAt: new Date("2027-03-28T06:15Z"),
        });
        expect((await listServices(context, month("2027-04"))).data[0]).toMatchObject({
            seriesId: series.id,
            timeZone: "America/New_York",
            startsAt: new Date("2027-04-04T06:15Z"),
        });
    });
});

describe("Reconciling updated time zone rules", () => {
    afterEach(() => vi.useRealTimers());

    it("recalculates future endpoints independently and resumes safely after an interrupted or overlapping startup", async () => {
        vi.setSystemTime(new Date("2027-02-01T12:00Z"));
        const [{ context }, { context: pendingContext }] = [
            await administeredChurch({ timeZone: "UTC" }),
            await administeredChurch({ timeZone: "UTC" }),
        ].sort((a, b) => a.church.id.localeCompare(b.church.id));
        const hours = { startTime: "09:00", endTime: "10:00", endsNextDay: false };
        const past = await createService(context, { ...hours, name: "Past", localDate: "2027-02-02" });
        const changed = await createService(context, { ...hours, name: "Changed", localDate: "2027-03-02" });
        const pending = await createService(pendingContext, { ...hours, name: "Pending", localDate: "2027-03-03" });
        const unaffected = await createService(context, { ...hours, name: "Unaffected", localDate: "2027-03-04" });
        vi.setSystemTime(new Date("2027-03-01T12:00Z"));

        let interrupted = true;
        const rules = {
            version: "9998b",
            resolve: (date: Parameters<typeof localHour>[0], time: string, zone: string) => {
                const baseline = localHour(date, time, zone);
                if (date.toString() === "2027-03-03") {
                    if (interrupted) throw new Error("Simulated interruption");
                    return { ...baseline, instant: null, offsets: time === "09:00" ? ["+01:00", "+00:00"] : [] };
                }
                if (date.toString() === "2027-03-04") return baseline;
                return { ...baseline, instant: new Date(`${date}T${time}${time === "09:00" ? "+01:00" : "+00:00"}`) };
            },
        };

        await expect(reconcileServiceTimeZoneRules(rules)).rejects.toThrow("Simulated interruption");
        const committed = await getService(context, changed.id);
        expect(committed.startsAt).toEqual(new Date("2027-03-02T08:00Z"));
        await expect(getService(pendingContext, pending.id)).resolves.toEqual(pending);
        interrupted = false;
        await Promise.all([reconcileServiceTimeZoneRules(rules), reconcileServiceTimeZoneRules(rules)]);

        const shifted = await getService(context, changed.id);
        expect(shifted).toMatchObject({
            startTime: "09:00",
            endTime: "10:00",
            startsAt: new Date("2027-03-02T08:00Z"),
            endsAt: new Date("2027-03-02T10:00Z"),
            timeStatus: "resolved",
        });
        expect(shifted.updatedAt).not.toEqual(changed.updatedAt);
        expect(shifted).toEqual(committed);
        const flagged = await getService(pendingContext, pending.id);
        expect(flagged).toMatchObject({
            timeZone: "UTC",
            startTime: "09:00",
            endTime: "10:00",
            startsAt: null,
            endsAt: null,
            timeStatus: "pending",
            pendingTimes: { start: { reason: "repeated", offsets: ["+01:00", "+00:00"] }, end: { reason: "skipped", offsets: [] } },
        });
        await expect(getService(context, unaffected.id)).resolves.toEqual(unaffected);
        await expect(getService(context, past.id)).resolves.toMatchObject({ startsAt: past.startsAt, updatedAt: past.updatedAt });

        await reconcileServiceTimeZoneRules({
            ...rules,
            resolve: () => {
                throw new Error("Same version should be skipped");
            },
        });
        await reconcileServiceTimeZoneRules({
            version: "9998a",
            resolve: () => {
                throw new Error("Older startup should be skipped");
            },
        });
        const resolved = await resolveServiceTime(
            pendingContext,
            pending.id,
            {
                start: { kind: "offset", offset: "+00:00" },
                end: { kind: "time", time: "10:30" },
            },
            flagged.updatedAt,
        );
        await expect(getService(pendingContext, pending.id)).resolves.toEqual(resolved);
        for (const churchContext of [context, pendingContext]) {
            const audits = (await listChurchAuditLogs(churchContext, listAuditLogsQuery.parse({}))).data;
            expect(audits.filter(({ action }) => action === "service.time-rules-reconciled")).toHaveLength(1);
        }
    });

    it("rechecks a write from a legacy replica instead of treating the previous instant as confirmed", async () => {
        vi.setSystemTime(new Date("2027-10-01T12:00Z"));
        const { context } = await administeredChurch({ timeZone: "UTC" });
        const service = await createService(context, {
            name: "Early worship",
            localDate: "2027-11-07",
            startTime: "08:00",
            endTime: "10:00",
            endsNextDay: false,
        });
        const rules = {
            version: "9998b",
            resolve: (date: Parameters<typeof localHour>[0], time: string, zone: string) =>
                time === "09:00" ? { date, time, instant: null, offsets: ["+01:00", "+00:00"] } : localHour(date, time, zone),
        };
        await reconcileServiceTimeZoneRules(rules);
        await writeLegacyServiceStart(service.id, "09:00", new Date("2027-11-07T09:00Z"));

        await reconcileServiceTimeZoneRules(rules);
        await expect(getService(context, service.id)).resolves.toMatchObject({
            startTime: "09:00",
            startsAt: null,
            timeStatus: "pending",
            pendingTimes: { start: { reason: "repeated", offsets: ["+01:00", "+00:00"] } },
        });
    });

    it("asks for a new end time if removing a repeated hour reverses the actual interval", async () => {
        vi.setSystemTime(new Date("2027-10-01T12:00Z"));
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const service = await createService(context, {
            name: "Early worship",
            localDate: "2027-11-07",
            startTime: "01:50",
            endTime: "01:10",
            endsNextDay: false,
        });
        await resolveServiceTime(context, service.id, {
            start: { kind: "offset", offset: "-04:00" },
            end: { kind: "offset", offset: "-05:00" },
        });
        await reconcileServiceTimeZoneRules({
            version: "9998b",
            resolve: (date, time) => ({ date, time, instant: new Date(`${date}T${time}-04:00`), offsets: [] }),
        });
        await expect(getService(context, service.id)).resolves.toMatchObject({
            startTime: "01:50",
            endTime: "01:10",
            startsAt: new Date("2027-11-07T05:50Z"),
            endsAt: null,
            timeStatus: "pending",
            pendingTimes: { start: null, end: { reason: "outOfOrder", offsets: [] } },
        });

        await expect(resolveServiceTime(context, service.id, { end: { kind: "time", time: "02:10" } })).resolves.toMatchObject({
            timeStatus: "resolved",
            endsAt: new Date("2027-11-07T07:10Z"),
        });
    });

    it("keeps a confirmed repeated offset while it is still valid under the new rules", async () => {
        vi.setSystemTime(new Date("2027-10-01T12:00Z"));
        const { context } = await administeredChurch({ timeZone: "America/New_York" });
        const pending = await createService(context, {
            name: "Early worship",
            localDate: "2027-11-07",
            startTime: "01:30",
            endTime: "02:30",
            endsNextDay: false,
        });
        const confirmed = await resolveServiceTime(context, pending.id, { start: { kind: "offset", offset: "-05:00" } });

        await reconcileServiceTimeZoneRules({ version: "9998b", resolve: localHour });
        await expect(getService(context, pending.id)).resolves.toEqual(confirmed);

        await reconcileServiceTimeZoneRules({
            version: "9998c",
            resolve: (date, time, zone) =>
                time !== "01:30" ? localHour(date, time, zone) : { date, time, instant: null, offsets: ["-03:00", "-04:00"] },
        });
        await expect(getService(context, pending.id)).resolves.toMatchObject({
            startsAt: null,
            timeStatus: "pending",
            pendingTimes: { start: { reason: "repeated", offsets: ["-03:00", "-04:00"] }, end: null },
        });
    });
});

describe("materializeServiceRange", () => {
    afterEach(() => vi.useRealTimers());

    it("materializes only occurrences inside [from, through] across month boundaries with auditUserId: null and idempotent service.created webhooks", async () => {
        // 2027-04-29 is Thursday (weekday 4). 28-day window [2027-04-29, 2027-05-26] spans April and May:
        // Thursdays inside window: Apr 29, May 6, May 13, May 20; May 27 is day +28 (excluded).
        vi.setSystemTime(new Date("2027-04-29T08:00:00Z"));
        const { church, context } = await administeredChurch({ timeZone: "UTC" });
        const endpoint = await createWebhookEndpoint(context, {
            url: "https://hooks.example.com/range",
            description: null,
            events: ["service.created"],
        });
        const series = await createServiceSeries(context, {
            name: "Midweek Cross-Month",
            weekday: 4,
            effectiveStartDate: "2027-04-01",
            startTime: "19:00",
            endTime: "20:00",
            endsNextDay: false,
        });

        const today = Temporal.PlainDate.from("2027-04-29");
        await materializeServiceRange(church.id, { from: today, through: today.add({ days: 27 }) }, { auditUserId: null });

        const rows = await db.service.findMany({
            where: { churchId: church.id, seriesId: series.id, deletedAt: null },
            orderBy: { localDate: "asc" },
            select: { localDate: true },
        });
        expect(rows.map((r) => r.localDate)).toEqual(["2027-04-29", "2027-05-06", "2027-05-13", "2027-05-20"]);

        const audits = (await listChurchAuditLogs(context, listAuditLogsQuery.parse({}))).data.filter(
            (entry) => entry.action === "service.generate",
        );
        expect(audits).toHaveLength(4);
        expect(audits.every((entry) => entry.user === null)).toBe(true);

        const firstDeliveries = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(firstDeliveries.data).toHaveLength(4);

        // Repeat call on same window is a no-op (zero extra audits or webhooks)
        await materializeServiceRange(church.id, { from: today, through: today.add({ days: 27 }) }, { auditUserId: null });
        const secondDeliveries = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(secondDeliveries.data).toHaveLength(4);
    });
});
