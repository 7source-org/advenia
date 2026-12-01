import { describe, expect, it, vi, afterEach } from "vitest";
import nodemailer, { type SendMailOptions } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { env } from "@/lib/env";
import { sendEmail } from "@/lib/email";
import { db } from "@/lib/db";
import { createChurchRow, regularLogin, linkLogin, personWithoutLogin, queuedJobs } from "@/test/db/factories";
import { listPersonsQuery, personCountsQuery } from "@/features/persons/schemas";
import { getPerson, updatePerson, listPersons, countPersons } from "@/features/persons/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { removeLoginPerson, confirmRetentionWarning, shouldDeliverRetentionWarning, previewRetention, runRetention } from "./service";

async function churchWithAdministrator() {
    const church = await createChurchRow();
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

async function acknowledgeWarnings() {
    for (const job of await queuedJobs("email.send")) {
        if (job.template === "retention-warning") await confirmRetentionWarning(job.props.warning);
    }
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
        await acknowledgeWarnings();
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2026-01-31T12:00:00Z"));
        expect((await queuedJobs("email.send")).filter((job) => job.template === "retention-warning")).toHaveLength(1);
        await runRetention();
        await acknowledgeWarnings();
        expect((await queuedJobs("email.send")).filter((job) => job.template === "retention-warning")).toHaveLength(1);
        vi.setSystemTime(new Date("2026-01-31T11:59:59Z"));
        await runRetention();
        await acknowledgeWarnings();
        expect((await getPerson(context, person.id)).active).toBe(false);
        vi.setSystemTime(new Date("2026-01-31T12:00:00Z"));
        await runRetention();
        await acknowledgeWarnings();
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
        await acknowledgeWarnings();
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2026-01-31T12:00:00Z"));
        expect((await listPersons(context, listPersonsQuery.parse({ filter: "removal-scheduled" }))).data.map(({ id }) => id)).toEqual([
            person.id,
        ]);
        expect((await countPersons(context, personCountsQuery.parse({})))["removal-scheduled"]).toBe(1);
        vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
        await updateChurch(admin.actor, church.id, { retentionMonths: 12 });
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2026-01-31T12:00:00Z"));
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        await acknowledgeWarnings();
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2026-02-01T12:00:00Z"));
        await updateChurch(admin.actor, church.id, { retentionMonths: 60 });
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        await acknowledgeWarnings();
        await updateChurch(admin.actor, church.id, { retentionMonths: null });
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        await acknowledgeWarnings();
        await updatePerson(context, person.id, { active: true });
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
        await updatePerson(context, person.id, { active: false });
        await runRetention();
        await acknowledgeWarnings();
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
    });

    it("processes inactive Churches and keeps active Links and unwarned Links safe", async () => {
        const { church, context } = await churchWithAdministrator();
        const inactive = await personWithoutLogin(church, { active: false, phone: "+5511987654321" });
        const active = await personWithoutLogin(church);
        await db.link.update({ where: { id: inactive.link.id }, data: { deactivatedAt: new Date("2020-01-01T12:00:00Z") } });
        await db.church.update({ where: { id: church.id }, data: { active: false } });
        await runRetention();
        await acknowledgeWarnings();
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
        await acknowledgeWarnings();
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
            data: {
                deactivatedAt: new Date("2020-01-01T00:00:00Z"),
                retentionWarnedAt: new Date("2020-01-02T00:00:00Z"),
                retentionWarningId: "delivered-warning-fixture",
            },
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
            await acknowledgeWarnings();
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
        await acknowledgeWarnings();
        const jobs = (await queuedJobs("email.send")).filter((job) => job.template === "retention-warning");
        expect(jobs).toHaveLength(2);
        expect(jobs.find((job) => job.to === admin.login.email)).toMatchObject({ locale: "es-419", props: { count: 2 } });
        expect(jobs.find((job) => job.to === secondAdmin.login.email)).toMatchObject({ locale: "pt-BR", props: { count: 2 } });
        expect(JSON.stringify(jobs)).not.toContain("Private Name");
        await runRetention();
        await acknowledgeWarnings();
        expect((await queuedJobs("email.send")).filter((job) => job.template === "retention-warning")).toHaveLength(2);
    });
});

describe("calendar retention periods", () => {
    it("clamps calendar months to the final day of February", async () => {
        const { church, context, admin } = await churchWithAdministrator();
        await updateChurch(admin.actor, church.id, { retentionMonths: 6 });
        await acknowledgeWarnings();
        const { person, link } = await personWithoutLogin(church, { active: false });
        await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2024-08-31T12:00:00Z") } });
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2025-01-29T12:00:00Z"));
        await runRetention();
        await acknowledgeWarnings();
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2025-02-28T12:00:00Z"));
    });
});

it("keeps overdue people safe after SMTP failure and starts the clock only after every administrator receives the warning", async () => {
    const { church, context } = await churchWithAdministrator();
    const another = await regularLogin();
    await linkLogin(another.login, church, { churchAdministrator: true });
    const { person, link } = await personWithoutLogin(church, { active: false });
    await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2020-01-01T00:00:00Z") } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
    await runRetention();
    const jobs = (await queuedJobs("email.send")).filter((job) => job.template === "retention-warning");
    expect(jobs).toHaveLength(2);
    await expect(sendEmail(jobs[0]!)).rejects.toThrow("SMTP");
    expect((await getPerson(context, person.id)).removalDate).toBeNull();
    await confirmRetentionWarning(jobs[0]!.props.warning);
    vi.setSystemTime(new Date("2030-02-01T12:00:00Z"));
    await runRetention();
    expect((await getPerson(context, person.id)).removalDate).toBeNull();
    const retried = (await queuedJobs("email.send")).filter((job) => job.template === "retention-warning");
    expect(retried).toHaveLength(3);
    expect(retried.at(-1)!.to).toBe(jobs[1]!.to);
    await expect(sendEmail(jobs[0]!)).resolves.toBeUndefined();
    await confirmRetentionWarning(retried.at(-1)!.props.warning);
    expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2030-03-03T12:00:00Z"));
    vi.setSystemTime(new Date("2030-02-02T12:00:00Z"));
    await confirmRetentionWarning(retried.at(-1)!.props.warning);
    expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2030-03-03T12:00:00Z"));
    await updatePerson(context, person.id, { active: true, phone: "+5511987654321" });
    expect(await shouldDeliverRetentionWarning(jobs[1]!.props.warning)).toBe(false);
});

it("previews people entering the proposed period within thirty days", async () => {
    const { church, context } = await churchWithAdministrator();
    const { link } = await personWithoutLogin(church, { active: false });
    await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2025-07-11T12:00:00Z") } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    expect(await previewRetention(context, 6)).toEqual({ count: 1, removalDate: new Date("2026-01-31T12:00:00Z") });
});

it("requires delivery proof for legacy queued dates and ignores receipts cancelled by reactivation", async () => {
    const { church, context } = await churchWithAdministrator();
    const { person, link } = await personWithoutLogin(church, { active: false, phone: "+5511987654321" });
    await db.link.update({
        where: { id: link.id },
        data: { deactivatedAt: new Date("2020-01-01T00:00:00Z"), retentionWarnedAt: new Date("2020-01-02T00:00:00Z") },
    });
    await runRetention();
    expect((await getPerson(context, person.id)).removalDate).toBeNull();
    const [warning] = (await queuedJobs("email.send")).filter((job) => job.template === "retention-warning");
    // An older running application may still write its queue timestamp during an expand migration.
    await db.link.update({ where: { id: link.id }, data: { retentionWarnedAt: new Date("2020-01-02T00:00:00Z") } });
    await runRetention();
    expect((await getPerson(context, person.id)).removalDate).toBeNull();
    await updatePerson(context, person.id, { active: true });
    await confirmRetentionWarning(warning!.props.warning);
    expect((await getPerson(context, person.id)).removalDate).toBeNull();
    await expect(sendEmail(warning!)).resolves.toBeUndefined();
});

it("starts retention only when the SMTP boundary accepts its warning", async () => {
    const { church, context } = await churchWithAdministrator();
    const { person, link } = await personWithoutLogin(church, { active: false });
    await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2020-01-01T00:00:00Z") } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2031-01-01T12:00:00Z"));
    await runRetention();
    const [warning] = (await queuedJobs("email.send")).filter((job) => job.template === "retention-warning");
    const transport = nodemailer.createTransport({ host: "smtp.example.invalid", port: 25 });
    const smtp = vi.fn<(options: SendMailOptions) => Promise<SMTPTransport.SentMessageInfo>>();
    const sending = vi.spyOn(transport, "sendMail").mockImplementation(smtp);
    const factory = vi.spyOn(nodemailer, "createTransport").mockReturnValue(transport);
    const previous = env.SMTP_HOST;
    env.SMTP_HOST = "smtp.example.invalid";
    try {
        smtp.mockRejectedValueOnce(new Error("SMTP temporarily unavailable"));
        await expect(sendEmail(warning!)).rejects.toThrow("SMTP temporarily unavailable");
        expect((await getPerson(context, person.id)).removalDate).toBeNull();
        smtp.mockResolvedValueOnce({
            messageId: "warning-receipt",
            envelopeTime: 1,
            messageTime: 1,
            messageSize: 100,
            envelope: { from: "advenia@example.com", to: [warning!.to] },
            accepted: [warning!.to],
            rejected: [],
            pending: [],
            response: "250 accepted",
        });
        await sendEmail(warning!);
        expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2031-01-31T12:00:00Z"));
    } finally {
        env.SMTP_HOST = previous;
        sending.mockRestore();
        factory.mockRestore();
        transport.close();
    }
});

it("replaces a deleted pending administrator with the current administrator before starting retention", async () => {
    const { church, context, admin } = await churchWithAdministrator();
    const leaving = await regularLogin();
    await linkLogin(leaving.login, church, { churchAdministrator: true });
    const { person, link } = await personWithoutLogin(church, { active: false });
    await db.link.update({ where: { id: link.id }, data: { deactivatedAt: new Date("2020-01-01T00:00:00Z") } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2032-01-01T12:00:00Z"));
    await runRetention();
    const original = (await queuedJobs("email.send")).filter((job) => job.template === "retention-warning");
    await confirmRetentionWarning(original.find((job) => job.to === admin.login.email)!.props.warning);
    await db.$transaction(async (tx) => {
        await removeLoginPerson(tx, leaving.login.id);
        await tx.user.delete({ where: { id: leaving.login.id } });
    });
    const replacement = await regularLogin();
    await linkLogin(replacement.login, church, { churchAdministrator: true });
    const obsolete = original.find((job) => job.to === leaving.login.email)!;
    expect(await shouldDeliverRetentionWarning(obsolete.props.warning)).toBe(false);
    await confirmRetentionWarning(obsolete.props.warning);
    expect((await getPerson(context, person.id)).removalDate).toBeNull();
    await runRetention();
    const warnings = (await queuedJobs("email.send")).filter((job) => job.template === "retention-warning");
    expect(warnings).toHaveLength(3);
    const renewed = warnings.find((job) => job.to === replacement.login.email)!;
    expect(renewed).toBeDefined();
    expect((await getPerson(context, person.id)).removalDate).toBeNull();
    expect(await shouldDeliverRetentionWarning(obsolete.props.warning)).toBe(false);
    await confirmRetentionWarning(obsolete.props.warning);
    expect((await getPerson(context, person.id)).removalDate).toBeNull();
    await confirmRetentionWarning(renewed.props.warning);
    expect((await getPerson(context, person.id)).removalDate).toEqual(new Date("2032-01-31T12:00:00Z"));
});
