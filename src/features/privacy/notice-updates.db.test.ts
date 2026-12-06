import { queuedEmails } from "@/test/db/emails";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createChurchRow, regularLogin, linkLogin, queuedJobs, personsWithoutLogin } from "@/test/db/factories";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { registerPerson, updatePerson } from "@/features/persons/service";
import {
    runNoticeChangeMailing,
    getNoticeDraft,
    publishNotice,
    saveNoticeDraft,
    copyConsentLink,
    giveConsent,
    giveOwnConsent,
    getConsentManagement,
    pullNoticeReadyText,
} from "./service";
import { brazilLgpdPtBr } from "./ready-texts/brazil-lgpd.pt-BR";

async function readyChurch() {
    const church = await createChurchRow();
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    await updateChurch(admin.actor, church.id, { dataProtectionContact: { name: "Secretary", email: "privacy@example.com" } });
    return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

describe("new Privacy notice versions", () => {
    it("requires a short change summary from version 2, leaving publication atomic on failure", async () => {
        const { context } = await readyChurch();
        await publishNotice(context, {});
        for (const summary of [undefined, null, "  ", "x".repeat(301)]) {
            await expect(publishNotice(context, { summary })).rejects.toMatchObject({ code: "CHANGE_SUMMARY_REQUIRED" });
        }
        expect((await getNoticeDraft(context)).nextVersion).toBe(2);
        expect((await publishNotice(context, { summary: "  Clearer retention  " })).summary).toBe("Clearer retention");
    });

    it("notifies only active given consents, including logins and Guardians, without changing proof", async () => {
        const { context, church, admin } = await readyChurch();
        await publishNotice(context, {});
        await giveOwnConsent(admin.actor, church.id, { language: "pt-BR", version: 1 });
        const adult = await registerPerson(context, { name: "Adult", email: "adult@example.com", language: "es-419" });
        const child = await registerPerson(context, { name: "Child", guardian: { name: "Guardian", email: "guardian@example.com" } });
        const inactive = await registerPerson(context, { name: "Inactive", email: "inactive@example.com" });
        const tokens: string[] = [];
        for (const person of [adult, child, inactive]) {
            const { url } = await copyConsentLink(context, person.id);
            const answer = await giveConsent(null, url.split("/").at(-1)!, { language: "pt-BR", version: 1, guardianConfirmed: true });
            tokens.push(answer.manageToken!);
        }
        await updatePerson(context, inactive.id, { active: false });
        await registerPerson(context, { name: "Pending", email: "pending@example.com" });
        await publishNotice(context, { summary: "A clearer explanation" });
        for (const mailing of await queuedJobs("privacy.notice-changed")) await runNoticeChangeMailing(mailing);
        const jobs = (await queuedEmails()).filter((job) => job.template === "privacy-notice-changed");
        expect(jobs.map((job) => job.to).sort()).toEqual([admin.login.email, "adult@example.com", "guardian@example.com"].sort());
        expect(jobs.find((job) => job.to === "adult@example.com")).toMatchObject({
            locale: "es-419",
            props: { summary: "A clearer explanation", url: expect.stringContaining("/consent-management/") },
        });
        expect(jobs.find((job) => job.to === "guardian@example.com")).toMatchObject({
            locale: "pt-BR",
            props: { url: expect.stringContaining("/consent-management/") },
        });
        expect(jobs.find((job) => job.to === admin.login.email)).toMatchObject({
            props: { url: expect.stringContaining(`/settings/churches/${church.id}`) },
        });
        expect(await getConsentManagement(null, tokens[0]!)).toMatchObject({
            consent: { state: "given", version: 1 },
            notice: { version: 2 },
        });
    });
});

describe("pulling the ready text", () => {
    it("refreshes placeholders and the shipped version, preserves translations and refuses stale drafts", async () => {
        const { context, church, admin } = await readyChurch();
        await getNoticeDraft(context);
        await saveNoticeDraft(context, { texts: { en: "<p>Keep the translation</p>" } });
        await db.privacyNoticeDraft.update({ where: { churchId: church.id }, data: { readyTextVersion: 0 } });
        expect((await getNoticeDraft(context)).newerReadyTextAvailable).toBe(true);
        await updateChurch(admin.actor, church.id, { name: "Renamed Church", retentionMonths: 6 });
        const current = await getNoticeDraft(context);
        const pulled = await pullNoticeReadyText(context, current.updatedAt);
        expect(pulled.texts["pt-BR"]).toContain("Renamed Church");
        expect(pulled.texts["pt-BR"]).toContain("por 6 meses");
        expect(pulled.texts.en).toBe("<p>Keep the translation</p>");
        expect(pulled.readyText).toEqual({ id: "brazil-lgpd", version: brazilLgpdPtBr.version });
        expect(pulled.texts["pt-BR"]).toContain("os períodos em que você não pode servir");
        expect(pulled.newerReadyTextAvailable).toBe(false);
        await expect(pullNoticeReadyText(context, current.updatedAt)).rejects.toMatchObject({ code: "STALE_RESOURCE" });
    });

    it("warns only when a ready-text publication states a different retention period", async () => {
        const { context, admin, church } = await readyChurch();
        await publishNotice(context, {});
        expect((await getNoticeDraft(context)).retentionMismatch).toBeNull();
        await updateChurch(admin.actor, church.id, { retentionMonths: null });
        expect((await getNoticeDraft(context)).retentionMismatch).toEqual({ publishedMonths: 24, currentMonths: null });
        await pullNoticeReadyText(context);
        await publishNotice(context, { summary: "Keep inactive data indefinitely" });
        expect((await getNoticeDraft(context)).retentionMismatch).toBeNull();
        await updateChurch(admin.actor, church.id, { retentionMonths: 12 });
        expect((await getNoticeDraft(context)).retentionMismatch).toEqual({ publishedMonths: null, currentMonths: 12 });
        await db.privacyNoticeDraft.update({ where: { churchId: church.id }, data: { readyTextId: null, readyTextVersion: null } });
        await publishNotice(context, { summary: "Our own notice" });
        expect((await getNoticeDraft(context)).retentionMismatch).toBeNull();
    });
});

it("publishes before fan-out and resumes delivery without duplicating a page", async () => {
    const { context, church, admin } = await readyChurch();
    await publishNotice(context, {});
    await giveOwnConsent(admin.actor, church.id, { language: "pt-BR", version: 1 });
    await publishNotice(context, { summary: "Clarified the notice" });
    expect((await queuedEmails()).filter((job) => job.template === "privacy-notice-changed")).toHaveLength(0);
    const jobs = await queuedJobs("privacy.notice-changed");
    expect(jobs).toHaveLength(1);
    await runNoticeChangeMailing(jobs[0]!);
    await runNoticeChangeMailing(jobs[0]!);
    expect((await queuedEmails()).filter((job) => job.template === "privacy-notice-changed")).toHaveLength(1);
});

it("resumes large notice mailings in bounded pages and refuses repeated publication spam", async () => {
    const { context, church } = await readyChurch();
    await publishNotice(context, {});
    await personsWithoutLogin(
        church,
        Array.from({ length: 120 }, (_, n) => ({ name: `Reader ${n}`, email: `reader-${n}@example.com` })),
    );
    await db.link.updateMany({
        where: { churchId: church.id, person: { userId: null } },
        data: {
            consentState: "given",
            consentVersion: 1,
            consentDate: new Date(),
            consentLanguage: "pt-BR",
            consentGivenBy: "person",
            consentChannel: "email",
            consentManageNonce: "stored-fixture-manage-nonce",
        },
    });
    await publishNotice(context, { summary: "A clearer notice" });
    const [first] = await queuedJobs("privacy.notice-changed");
    await runNoticeChangeMailing(first!);
    expect((await queuedEmails()).filter((job) => job.template === "privacy-notice-changed")).toHaveLength(100);
    await runNoticeChangeMailing(first!);
    for (const job of await queuedJobs("privacy.notice-changed")) await runNoticeChangeMailing(job);
    const emails = (await queuedEmails()).filter((job) => job.template === "privacy-notice-changed");
    expect(emails).toHaveLength(120);
    expect(new Set(emails.map((job) => job.to)).size).toBe(120);
    for (let number = 3; number <= 6; number++) await publishNotice(context, { summary: `Revision ${number}` });
    await expect(publishNotice(context, { summary: "One too many" })).rejects.toMatchObject({ status: 429 });
    expect((await getNoticeDraft(context)).nextVersion).toBe(7);
});
