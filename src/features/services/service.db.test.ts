import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext } from "@/features/churches/service";
import { createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { apiKeyActorFor, administeredChurch, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { listServicesQuery } from "./schemas";
import { createService, deleteService, getService, listServices, resolveServiceTime, setServiceStatus, updateService } from "./service";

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
        const cancelled = await setServiceStatus(context, moved.id, "cancelled", moved.updatedAt);
        expect((await listServices(context, month("2028-01"))).data).toEqual([cancelled]);
        expect(cancelled.status).toBe("cancelled");
        await expect(deleteService(context, moved.id, moved.updatedAt)).rejects.toMatchObject({ status: 412 });
        const reopened = await setServiceStatus(context, moved.id, "scheduled", cancelled.updatedAt);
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
        const cancelled = await setServiceStatus(context, created.id, "cancelled");
        vi.setSystemTime(new Date("2028-01-01T02:00Z"));
        expect(await getService(context, created.id)).toMatchObject({ status: "cancelled", hasStarted: true });
        await expect(updateService(context, created.id, { name: "History" })).rejects.toMatchObject({ code: "SERVICE_STARTED" });
        await expect(setServiceStatus(context, created.id, "scheduled")).rejects.toMatchObject({ code: "SERVICE_STARTED" });
        await expect(setServiceStatus(context, created.id, "cancelled")).rejects.toMatchObject({ code: "SERVICE_STARTED" });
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
