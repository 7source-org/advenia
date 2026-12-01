import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext } from "@/features/churches/service";
import { createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { apiKeyActorFor, createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { listServicesQuery } from "./schemas";
import { createService, listServices } from "./service";

async function administeredChurch(timeZone = "America/Sao_Paulo") {
    const church = await createChurchRow({ timeZone });
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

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
