import { describe, expect, it } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { createService, createServiceSeries } from "@/features/services/service";
import { implicitPositionId } from "@/features/services/plan";
import { administeredChurch, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { listSchedulesQuery } from "./schemas";
import { getSchedule, listSchedules, saveCoverage } from "./service";

const month = (value: string, ministryId?: string) => listSchedulesQuery.parse({ month: value, ministryId });

async function fixtures() {
    const { church, context } = await administeredChurch();
    const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
    const welcome = await createMinistry(context, { name: "Welcome", icon: "users", description: null });
    const positionId = implicitPositionId(music.id);
    const ministries = [
        { ministryId: music.id, positions: [{ positionId, coverageOverride: 3 }] },
        { ministryId: welcome.id, positions: [{ positionId: implicitPositionId(welcome.id) }] },
    ];
    const service = await createService(context, {
        name: "Watch night",
        localDate: "2028-12-31",
        startTime: "23:00",
        endTime: "01:00",
        endsNextDay: true,
        ministries,
    });
    const key = { serviceId: service.id, ministryId: music.id };
    return { church, context, music, welcome, positionId, service, key, ministries };
}

describe("Scheduling a Service", () => {
    it("lists plans by local start month and leaves the Schedule absent until the first save", async () => {
        const { context, music, positionId, service, key, ministries } = await fixtures();
        await createServiceSeries(context, {
            name: "Weekly worship",
            weekday: 6,
            effectiveStartDate: "2028-12-02",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries,
        });
        const december = await listSchedules(context, month("2028-12", music.id));
        expect(december.data).toHaveLength(6);
        expect(december.data.at(-1)).toMatchObject({
            service: { id: service.id, localDate: "2028-12-31" },
            ministries: [{ ministryId: music.id, status: "absent" }],
        });
        expect((await listSchedules(context, month("2029-01", music.id))).data).not.toContainEqual(
            expect.objectContaining({ service: expect.objectContaining({ id: service.id }) }),
        );
        const editor = await getSchedule(context, key);
        expect(editor).toMatchObject({ id: null, status: "absent", positions: [{ positionId, target: 3, targetOverride: null }] });
        expect((await getSchedule(context, key)).id).toBeNull();
        const draft = await saveCoverage(context, key, { positionId, targetOverride: 4 }, editor.updatedAt);
        expect(draft).toMatchObject({ id: expect.any(String), status: "draft", positions: [{ positionId, target: 4, targetOverride: 4 }] });
        expect(await getSchedule(context, key)).toEqual(draft);
        expect((await listSchedules(context, month("2028-12", music.id))).data.at(-1)?.ministries[0]?.status).toBe("draft");
    });

    it("serializes the first saves and keeps a single current Draft", async () => {
        const { context, key, positionId } = await fixtures();
        const [a, b] = await Promise.all([
            saveCoverage(context, key, { positionId, targetOverride: 5 }),
            saveCoverage(context, key, { positionId, targetOverride: 6 }),
        ]);
        expect(a.id).toBe(b.id);
        expect(await getSchedule(context, key)).toMatchObject({ id: a.id, status: "draft" });
        const stale = a.updatedAt < b.updatedAt ? a : b;
        await expect(saveCoverage(context, key, { positionId, targetOverride: 5 }, stale.updatedAt)).rejects.toMatchObject({ status: 412 });
    });

    it("confines Drafts to the managers of the Ministry in their own Church", async () => {
        const { church, context, key, music, welcome, positionId } = await fixtures();
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        await expect(getSchedule(memberContext, key)).rejects.toMatchObject({ status: 403 });
        await nameMinistryLeader(context, music.id, { personId: member.login.personId });
        const leader = await resolveChurchContext(member.actor, { id: church.id });
        await saveCoverage(leader, key, { positionId, targetOverride: 5 });
        await expect(listSchedules(leader, month("2028-12", welcome.id))).rejects.toMatchObject({ status: 403 });
        await expect(getSchedule(leader, { ...key, ministryId: welcome.id })).rejects.toMatchObject({ status: 403 });
        const { context: other } = await administeredChurch();
        await expect(getSchedule(other, key)).rejects.toMatchObject({ status: 404 });
        const { actor } = await instanceAdministrator();
        const reader = await resolveChurchContext(actor, { id: church.id });
        expect(await getSchedule(reader, key)).toMatchObject({ id: null, status: "absent", canEdit: false });
        await expect(saveCoverage(reader, key, { positionId, targetOverride: 6 })).rejects.toMatchObject({ status: 403 });
    });
});
