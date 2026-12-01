import { describe, expect, it, vi, afterEach } from "vitest";
import { db } from "@/lib/db";
import { createChurchRow, regularLogin, linkLogin, personWithoutLogin, queuedJobs } from "@/test/db/factories";
import { listPersonsQuery, personCountsQuery } from "@/features/persons/schemas";
import { getPerson, updatePerson, listPersons, countPersons } from "@/features/persons/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { previewRetention, runRetention } from "./service";

async function churchWithAdministrator() {
    const church = await createChurchRow();
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

afterEach(() => vi.useRealTimers());

describe("inactive Link retention", () => {
    it("warns once and gives an overdue Link thirty days before removing it", async () => {
        const { church, context } = await churchWithAdministrator();
        const { person, link } = await personWithoutLogin(church, { active: false, phone: "+5511987654321" });
        await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2023-01-01T12:00:00Z") } });
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
        await runRetention();
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2026-01-31T12:00:00Z"));
        expect((await queuedJobs("email.send")).filter((job) => job.template === "retention-warning")).toHaveLength(1);
        await runRetention();
        expect((await queuedJobs("email.send")).filter((job) => job.template === "retention-warning")).toHaveLength(1);
        vi.setSystemTime(new Date("2026-01-31T11:59:59Z"));
        await runRetention();
        expect((await getPerson(context, person.id)).active).toBe(false);
        vi.setSystemTime(new Date("2026-01-31T12:00:00Z"));
        await runRetention();
        await expect(getPerson(context, person.id)).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
    });
});

describe("changing inactive Link retention", () => {
    it("previews shortening, schedules safely, cancels distant warnings and restarts on reactivation", async () => {
        const { church, context, admin } = await churchWithAdministrator();
        const { person, link } = await personWithoutLogin(church, { active: false, phone: "+5511987654321" });
        await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2025-01-01T12:00:00Z") } });
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
        expect(await previewRetention(context, 6)).toEqual({ count: 1, removalDate: new Date("2026-01-31T12:00:00Z") });
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2026-01-31T12:00:00Z"));
        expect((await listPersons(context, listPersonsQuery.parse({ filter: "removal-scheduled" }))).data.map(({ id }) => id)).toEqual([
            person.id,
        ]);
        expect((await countPersons(context, personCountsQuery.parse({})))["removal-scheduled"]).toBe(1);
        vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
        await updateChurch(admin.actor, church.id, { retentionMonths: 12 });
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2026-01-31T12:00:00Z"));
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2026-02-01T12:00:00Z"));
        await updateChurch(admin.actor, church.id, { retentionMonths: 60 });
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        await updateChurch(admin.actor, church.id, { retentionMonths: null });
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        await updatePerson(context, person.id, { active: true });
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
        await updatePerson(context, person.id, { active: false });
        await runRetention();
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
    });

    it("processes inactive Churches and keeps active Links and unwarned Links safe", async () => {
        const { church, context } = await churchWithAdministrator();
        const inactive = await personWithoutLogin(church, { active: false, phone: "+5511987654321" });
        const active = await personWithoutLogin(church);
        await db.link.update({ where: { id: inactive.link.id }, data: { deactivatedAt: new Date("2020-01-01T12:00:00Z") } });
        await db.church.update({ where: { id: church.id }, data: { active: false } });
        await runRetention();
        expect((await queuedJobs("email.send")).filter((job) => job.template === "retention-warning")).toHaveLength(1);
        expect((await getPerson(context, inactive.person.id)).removalDate).not.toBeNull();
        expect((await getPerson(context, active.person.id)).removalDate).toBeNull();
    });
});

describe("retention authorization and isolation", () => {
    it("hides scheduled removals from other readers and denies changing retention", async () => {
        const { church, context, admin } = await churchWithAdministrator();
        const { person, link } = await personWithoutLogin(church, { active: false, phone: "+5511987654321" });
        await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2020-01-01T12:00:00Z") } });
        await runRetention();
        expect((await getPerson(context, person.id)).removalDate).not.toBeNull();
        const { instanceAdministrator } = await import("@/test/db/factories");
        const instance = await instanceAdministrator();
        const other = await resolveChurchContext(instance.actor, { id: church.id });
        expect((await getPerson(other, person.id)).removalDate).toBeUndefined();
        await expect(previewRetention(other, 6)).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(updateChurch(instance.actor, church.id, { retentionMonths: 6 })).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(listPersons(other, listPersonsQuery.parse({ filter: "removal-scheduled" }))).rejects.toMatchObject({
            code: "FORBIDDEN",
        });
        const before = (await resolveChurchContext(admin.actor, { id: church.id })).church.updatedAt;
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 }, before);
        await expect(updateChurch(admin.actor, church.id, { retentionMonths: 12 }, before)).rejects.toMatchObject({
            code: "STALE_RESOURCE",
        });
    });
});

describe("retention failures", () => {
    it("continues removing other Links when one removal fails", async () => {
        const { church, context } = await churchWithAdministrator();
        const first = await personWithoutLogin(church, { active: false });
        const second = await personWithoutLogin(church, { active: false });
        await db.link.updateMany({
            where: { id: { in: [first.link.id, second.link.id] } },
            data: { deactivatedAt: new Date("2020-01-01T00:00:00Z"), retentionWarnedAt: new Date("2020-01-02T00:00:00Z") },
        });
        // A database failure at the real persistence boundary, without mocking the service or its collaborators.
        await db.$executeRawUnsafe(
            `CREATE FUNCTION fail_one_retention_removal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id = '${first.link.id}' THEN RAISE EXCEPTION 'Test removal failure'; END IF; RETURN OLD; END $$`,
        );
        await db.$executeRawUnsafe(
            'CREATE TRIGGER fail_one_retention_removal BEFORE DELETE ON "link" FOR EACH ROW EXECUTE FUNCTION fail_one_retention_removal()',
        );
        try {
            await runRetention();
            expect((await getPerson(context, first.person.id)).active).toBe(false);
            await expect(getPerson(context, second.person.id)).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
        } finally {
            await db.$executeRawUnsafe('DROP TRIGGER fail_one_retention_removal ON "link"');
            await db.$executeRawUnsafe("DROP FUNCTION fail_one_retention_removal()");
        }
    });
});

describe("retention warning recipients", () => {
    it("sends one count-only warning per administrator, in their language, for the whole Church", async () => {
        const { church, admin } = await churchWithAdministrator();
        await db.user.update({ where: { id: admin.login.id }, data: { locale: "es-419" } });
        const secondAdmin = await regularLogin();
        await linkLogin(secondAdmin.login, church, { churchAdministrator: true });
        const a = await personWithoutLogin(church, { active: false, name: "Private Name One" });
        const b = await personWithoutLogin(church, { active: false, name: "Private Name Two" });
        await db.link.updateMany({
            where: { id: { in: [a.link.id, b.link.id] } },
            data: { deactivatedAt: new Date("2020-01-01T00:00:00Z") },
        });
        await runRetention();
        const jobs = (await queuedJobs("email.send")).filter((job) => job.template === "retention-warning");
        expect(jobs).toHaveLength(2);
        expect(jobs.find((job) => job.to === admin.login.email)).toMatchObject({ locale: "es-419", props: { count: 2 } });
        expect(jobs.find((job) => job.to === secondAdmin.login.email)).toMatchObject({ locale: "pt-BR", props: { count: 2 } });
        expect(JSON.stringify(jobs)).not.toContain("Private Name");
        await runRetention();
        expect((await queuedJobs("email.send")).filter((job) => job.template === "retention-warning")).toHaveLength(2);
    });
});

describe("calendar retention periods", () => {
    it("clamps calendar months to the final day of February", async () => {
        const { church, context, admin } = await churchWithAdministrator();
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        const { person, link } = await personWithoutLogin(church, { active: false });
        await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2024-08-31T12:00:00Z") } });
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2025-01-29T12:00:00Z"));
        await runRetention();
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2025-02-28T12:00:00Z"));
    });
});
