import { afterEach, describe, expect, it, vi } from "vitest";
import { addMinistryPerson, createMinistry } from "@/features/ministries/service";
import { updatePerson } from "@/features/persons/service";
import { giveOwnConsent, publishNotice } from "@/features/privacy/service";
import { addAssignment, publishSchedule, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService, createServiceSeries } from "@/features/services/service";
import { createSwap } from "@/features/swaps/service";
import { db } from "@/lib/db";
import { administeredChurch, apiKeyActorFor, linkLogin, regularLogin } from "@test/db/factories";
import { myChurchContextsQuery } from "./schemas";
import { listMyChurchContexts, resolveChurchContext, updateChurch } from "./service";

const contextsOf = async (actor: Parameters<typeof listMyChurchContexts>[0]) =>
    (await listMyChurchContexts(actor, myChurchContextsQuery.parse({ pageSize: 100 }))).data;

async function setupChurchWithNotice(overrides: Parameters<typeof administeredChurch>[0] = {}) {
    const { church, context } = await administeredChurch({ timeZone: "UTC", defaultLanguage: "en", ...overrides });
    await updateChurch(context.actor, church.id, {
        dataProtectionContact: { name: "Privacy Desk", email: "privacy@example.com" },
    });
    const refreshed = await resolveChurchContext(context.actor, { id: church.id });
    await publishNotice(refreshed, {});
    return { church, context: refreshed };
}

async function linkWithConsent(
    login: { id: string; personId: string },
    actor: Parameters<typeof resolveChurchContext>[0],
    church: { id: string },
) {
    const link = await linkLogin(login, church);
    await giveOwnConsent(actor, church.id, { version: 1, language: "en" });
    return link;
}

describe("listMyChurchContexts — hasPendingPersonalAction", () => {
    afterEach(() => vi.useRealTimers());

    it("marks Pending published Assignments needing response (including past confirmation deadline and cross-midnight in-progress) and clears on Confirmed, Declined, cancelled, timePending or ended", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, context } = await setupChurchWithNotice();
        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 2 });
        const adminContext = await resolveChurchContext(context.actor, { id: church.id });

        const music = await createMinistry(adminContext, { name: "Music", icon: "music", description: null });
        const pos = implicitPositionId(music.id);
        const member = await regularLogin({ name: "Alice" });
        await linkWithConsent(member.login, member.actor, church);
        await addMinistryPerson(adminContext, music.id, { personId: member.login.personId });

        // Clean baseline
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: false })]);

        // Cross-midnight Service: 2028-06-05 23:00 -> 2028-06-06 01:00 UTC (deadline 2028-06-03)
        const overnight = await createService(adminContext, {
            name: "Watch Night",
            localDate: "2028-06-05",
            startTime: "23:00",
            endTime: "01:00",
            endsNextDay: true,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const key = { serviceId: overnight.id, ministryId: music.id };
        await addAssignment(adminContext, key, { personId: member.login.personId, positionId: pos });
        // Draft Assignment never triggers
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: false })]);

        const published = await publishSchedule(adminContext, key);
        const assignmentId = published.positions[0]!.assignments[0]!.id;
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: true })]);

        // Past confirmation deadline (2028-06-04), still before endsAt -> still true
        vi.setSystemTime(new Date("2028-06-04T12:00:00Z"));
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: true })]);

        // Cross-midnight in-progress after midnight (2028-06-06 00:30 < endsAt 01:00) -> still true
        vi.setSystemTime(new Date("2028-06-06T00:30:00Z"));
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: true })]);

        // Ended (2028-06-06 01:00 === endsAt) -> false
        vi.setSystemTime(new Date("2028-06-06T01:00:00Z"));
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: false })]);

        // Back before start: Confirm clears it; Decline clears it; Cancelled clears it
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const memberCtx = await resolveChurchContext(member.actor, { id: church.id });
        await respondToAssignment(memberCtx, key, assignmentId, {
            response: "confirm",
            publishedAt: published.publishedAt!.toISOString(),
        });
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: false })]);

        await respondToAssignment(memberCtx, key, assignmentId, {
            response: "decline",
            publishedAt: published.publishedAt!.toISOString(),
        });
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: false })]);

        // Cancelled Service with Pending Assignment -> false
        const toCancel = await createService(adminContext, {
            name: "Cancelled Worship",
            localDate: "2028-06-10",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const cancelKey = { serviceId: toCancel.id, ministryId: music.id };
        await addAssignment(adminContext, cancelKey, { personId: member.login.personId, positionId: pos });
        await publishSchedule(adminContext, cancelKey);
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: true })]);
        await changeServiceStatus(adminContext, toCancel.id, "cancel");
        expect(await contextsOf(member.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: false })]);

        // timePending Service with Pending Assignment -> false
        const ny = await setupChurchWithNotice({ timeZone: "America/New_York" });
        const nyMusic = await createMinistry(ny.context, { name: "Sound", icon: "audio-lines", description: null });
        const nyPos = implicitPositionId(nyMusic.id);
        await linkWithConsent(member.login, member.actor, ny.church);
        await addMinistryPerson(ny.context, nyMusic.id, { personId: member.login.personId });
        // 2027-03-14 02:15 in America/New_York is skipped (DST spring-forward -> timeStatus pending)
        vi.setSystemTime(new Date("2027-03-01T12:00:00Z"));
        const pendingTimeService = await createService(ny.context, {
            name: "DST Service",
            localDate: "2027-03-14",
            startTime: "02:15",
            endTime: "04:00",
            endsNextDay: false,
            ministries: [{ ministryId: nyMusic.id, positions: [{ positionId: nyPos }] }],
        });
        // Insert a Published Schedule directly for the timePending Service (e.g. a Service that became timePending after publication)
        const nyLink = await db.link.findFirstOrThrow({
            where: { churchId: ny.church.id, personId: member.login.personId },
            select: { id: true },
        });
        await db.schedule.create({
            data: {
                serviceId: pendingTimeService.id,
                ministryId: nyMusic.id,
                status: "published",
                publishedAt: new Date("2027-03-01T12:00:00Z"),
                publishedPositions: [],
                assignments: { create: { linkId: nyLink.id, positionId: nyPos, status: "pending" } },
            },
        });
        const nyEntry = (await contextsOf(member.actor)).find((c) => c.id === ny.church.id);
        expect(nyEntry?.hasPendingPersonalAction).toBe(false);
    });

    it("marks received Pending Swaps/Handovers before startsAt, excludes started Swaps without mutating Postgres, and ignores sent Swaps", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, context } = await setupChurchWithNotice();
        const music = await createMinistry(context, { name: "Music", icon: "music", description: null });
        const pos = implicitPositionId(music.id);

        const requester = await regularLogin({ name: "Requester" });
        const recipient = await regularLogin({ name: "Recipient" });
        await linkWithConsent(requester.login, requester.actor, church);
        await linkWithConsent(recipient.login, recipient.actor, church);
        await addMinistryPerson(context, music.id, { personId: requester.login.personId });
        await addMinistryPerson(context, music.id, { personId: recipient.login.personId });

        const service = await createService(context, {
            name: "Sabbath Worship",
            localDate: "2028-06-03",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(context, key, { personId: requester.login.personId, positionId: pos });
        const published = await publishSchedule(context, key);
        const assignmentId = published.positions[0]!.assignments[0]!.id;

        // Requester confirms their Assignment so only the Swap matters
        const reqCtx = await resolveChurchContext(requester.actor, { id: church.id });
        await respondToAssignment(reqCtx, key, assignmentId, {
            response: "confirm",
            publishedAt: published.publishedAt!.toISOString(),
        });

        const swap = await createSwap(reqCtx, {
            kind: "handover",
            requesterAssignmentId: assignmentId,
            requesterSchedulePublishedAt: published.publishedAt!.toISOString(),
            recipientPersonId: recipient.login.personId,
            reason: null,
        });

        // Recipient sees true (session and read API key); requester (sent) sees false
        expect(await contextsOf(recipient.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: true })]);
        expect(await contextsOf(apiKeyActorFor(recipient.login, ["read"]))).toEqual([
            expect.objectContaining({ id: church.id, hasPendingPersonalAction: true }),
        ]);
        expect(await contextsOf(requester.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: false })]);

        // After Service starts (2028-06-03 09:00 === startsAt): returns false WITHOUT mutating SwapRequest.status
        vi.setSystemTime(new Date("2028-06-03T09:00:00Z"));
        expect(await contextsOf(recipient.actor)).toEqual([expect.objectContaining({ id: church.id, hasPendingPersonalAction: false })]);
        const row = await db.swapRequest.findUniqueOrThrow({ where: { id: swap.id }, select: { status: true } });
        expect(row.status).toBe("pending");
    });

    it("marks active own Consent prompt for interactive sessions only, suppresses it for read API keys while preserving Assignments/Swaps, and ignores minors or unpublished notices", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const publishedChurch = await setupChurchWithNotice({ name: "Published Notice Church" });
        const unpublishedChurch = await administeredChurch({ name: "Unpublished Notice Church", timeZone: "UTC", defaultLanguage: "en" });

        const adult = await regularLogin({ name: "Adult" });
        await linkLogin(adult.login, publishedChurch.church);
        await linkLogin(adult.login, unpublishedChurch.church);

        // Session: true on published Church (own Consent prompt), false on unpublished Church
        const sessionContexts = await contextsOf(adult.actor);
        expect(sessionContexts.map(({ id, hasPendingPersonalAction }) => ({ id, hasPendingPersonalAction }))).toEqual([
            { id: publishedChurch.church.id, hasPendingPersonalAction: true },
            { id: unpublishedChurch.church.id, hasPendingPersonalAction: false },
        ]);

        // Read API key: own Consent prompt is suppressed -> false on published Church
        const readKey = apiKeyActorFor(adult.login, ["read"]);
        const keyContextsBefore = await contextsOf(readKey);
        expect(keyContextsBefore.map(({ id, hasPendingPersonalAction }) => ({ id, hasPendingPersonalAction }))).toEqual([
            { id: publishedChurch.church.id, hasPendingPersonalAction: false },
            { id: unpublishedChurch.church.id, hasPendingPersonalAction: false },
        ]);

        // Same API key still gets true once the Person has a needsResponse Assignment
        const music = await createMinistry(publishedChurch.context, { name: "Music", icon: "music", description: null });
        const pos = implicitPositionId(music.id);
        await addMinistryPerson(publishedChurch.context, music.id, { personId: adult.login.personId });
        const service = await createService(publishedChurch.context, {
            name: "Worship",
            localDate: "2028-06-05",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const key = { serviceId: service.id, ministryId: music.id };
        await addAssignment(publishedChurch.context, key, { personId: adult.login.personId, positionId: pos });
        await publishSchedule(publishedChurch.context, key);

        const keyContextsAfter = await contextsOf(readKey);
        expect(keyContextsAfter.find((c) => c.id === publishedChurch.church.id)?.hasPendingPersonalAction).toBe(true);

        // Minor Link: Condition 3 returns false even with published notice and interactive session
        const minor = await regularLogin({ name: "Minor" });
        await linkLogin(minor.login, publishedChurch.church);
        await updatePerson(publishedChurch.context, minor.login.personId, {
            guardian: { name: "Guardian", email: "guardian@example.com" },
        });
        expect(await contextsOf(minor.actor)).toEqual([
            expect.objectContaining({ id: publishedChurch.church.id, hasPendingPersonalAction: false }),
        ]);
    });

    it("never triggers on leader/admin operational items and batches across multiple Churches with zero writes", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        // Church A: leader/admin operational items only (leaderless Ministry, Draft Schedule, Service series not materialized)
        const churchA = await setupChurchWithNotice({ name: "Alpha Church" });
        // Church B: personal Assignment needing response
        const churchB = await setupChurchWithNotice({ name: "Beta Church" });
        // Church C: completely clean
        const churchC = await setupChurchWithNotice({ name: "Gamma Church" });

        const person = await regularLogin({ name: "Multi Church Leader" });
        await linkLogin(person.login, churchA.church, { churchAdministrator: true });
        await giveOwnConsent(person.actor, churchA.church.id, { version: 1, language: "en" });
        await linkWithConsent(person.login, person.actor, churchB.church);
        await linkWithConsent(person.login, person.actor, churchC.church);

        // Operational items in Alpha: leaderless Ministry + Draft with vacancies + Service series starting next month
        const alphaCtx = await resolveChurchContext(person.actor, { id: churchA.church.id });
        const leaderless = await createMinistry(alphaCtx, { name: "Deacons", icon: "users", description: null });
        const otherMember = await regularLogin({ name: "Colleague" });
        await linkWithConsent(otherMember.login, otherMember.actor, churchA.church);
        await addMinistryPerson(alphaCtx, leaderless.id, { personId: otherMember.login.personId });
        const alphaPos = implicitPositionId(leaderless.id);
        await createServiceSeries(alphaCtx, {
            name: "Weekly Sabbath",
            weekday: 6,
            effectiveStartDate: "2028-07-01",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: leaderless.id, positions: [{ positionId: alphaPos }] }],
        });
        const alphaService = await createService(alphaCtx, {
            name: "Midweek",
            localDate: "2028-06-07",
            startTime: "19:30",
            endTime: "20:30",
            endsNextDay: false,
            ministries: [{ ministryId: leaderless.id, positions: [{ positionId: alphaPos, coverageOverride: 3 }] }],
        });
        // Draft Schedule with vacant Positions
        await addAssignment(
            alphaCtx,
            { serviceId: alphaService.id, ministryId: leaderless.id },
            {
                personId: otherMember.login.personId,
                positionId: alphaPos,
            },
        );

        // Personal Assignment in Beta
        const betaMinistry = await createMinistry(churchB.context, { name: "Music", icon: "music", description: null });
        const betaPos = implicitPositionId(betaMinistry.id);
        await addMinistryPerson(churchB.context, betaMinistry.id, { personId: person.login.personId });
        const betaService = await createService(churchB.context, {
            name: "Beta Worship",
            localDate: "2028-06-04",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: betaMinistry.id, positions: [{ positionId: betaPos }] }],
        });
        const betaKey = { serviceId: betaService.id, ministryId: betaMinistry.id };
        await addAssignment(churchB.context, betaKey, { personId: person.login.personId, positionId: betaPos });
        await publishSchedule(churchB.context, betaKey);

        const serviceCountBefore = await db.service.count();
        const auditCountBefore = await db.auditLog.count();

        const results = await contextsOf(person.actor);
        expect(results.map(({ name, hasPendingPersonalAction }) => ({ name, hasPendingPersonalAction }))).toEqual([
            { name: "Alpha Church", hasPendingPersonalAction: false },
            { name: "Beta Church", hasPendingPersonalAction: true },
            { name: "Gamma Church", hasPendingPersonalAction: false },
        ]);

        // Zero writes performed (no series materialization, no audit entries)
        expect(await db.service.count()).toBe(serviceCountBefore);
        expect(await db.auditLog.count()).toBe(auditCountBefore);
    });
});
