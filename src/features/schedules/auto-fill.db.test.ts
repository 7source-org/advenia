import { queuedEmails } from "@test/db/emails";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader, updateMinistryPersonPositions } from "@/features/ministries/service";
import { updatePerson } from "@/features/persons/service";
import { archivePosition, createPosition } from "@/features/positions/service";
import { publishNotice } from "@/features/privacy/service";
import { changeServiceStatus, createService, createServiceSeries } from "@/features/services/service";
import { implicitPositionId } from "@/features/services/plan";
import { createChurchUnavailability, createMyUnavailability } from "@/features/unavailability/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { db } from "@/lib/db";
import {
    administeredChurch,
    createChurchRow,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    regularLogin,
} from "@test/db/factories";
import { monthAutoFillPreviewQuery, singleAutoFillPreviewQuery } from "./schemas";
import {
    addAssignment,
    applyMonthSchedulesAutoFill,
    applySingleScheduleAutoFill,
    getSchedule,
    previewMonthSchedulesAutoFill,
    previewSingleScheduleAutoFill,
    publishSchedule,
    respondToAssignment,
    saveCoverage,
} from "./service";

const queryOf = (variant = 0) => singleAutoFillPreviewQuery.parse({ variant });
const monthQueryOf = (month: string, ministryId?: string, variant = 0) =>
    monthAutoFillPreviewQuery.parse({ month, ...(ministryId && { ministryId }), variant });

async function setupChurch(requireConsent = false) {
    const { church, context } = await administeredChurch();
    if (!requireConsent) {
        await updateChurch(context.actor, church.id, { requireConsent: false });
        return { church, context: await resolveChurchContext(context.actor, { id: church.id }) };
    }
    return { church, context };
}

async function addMember(
    context: Awaited<ReturnType<typeof administeredChurch>>["context"],
    church: Awaited<ReturnType<typeof administeredChurch>>["church"],
    ministryId: string,
    name: string,
    options: { guest?: boolean; active?: boolean } = {},
) {
    const login = await regularLogin({ name });
    const link = await linkLogin(login.login, church, { active: options.active ?? true });
    if (options.guest) {
        await updatePerson(context, login.login.personId, { guest: true });
    }
    await addMinistryPerson(context, ministryId, { personId: login.login.personId });
    return { ...login, link };
}

describe("Single Draft Schedule auto-fill", () => {
    afterEach(() => vi.useRealTimers());

    it("preserves manual Assignments and targetOverrides, fills only remaining vacancies as Draft without notifications/webhooks, and writes an anonymized audit entry", async () => {
        const { church, context } = await setupChurch(false);
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 1 });
        const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 1 });
        const webhook = await createWebhookEndpoint(context, {
            url: "https://example.com/hook",
            description: null,
            events: ["schedule.published", "assignment.added"],
        });

        const alice = await addMember(context, church, music.id, "Alice Manual");
        const bob = await addMember(context, church, music.id, "Bob Auto");
        const carol = await addMember(context, church, music.id, "Carol Auto");

        const service = await createService(context, {
            name: "Divine Service",
            localDate: "2028-12-09",
            startTime: "10:30",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [
                {
                    ministryId: music.id,
                    positions: [{ positionId: keyboard.id }, { positionId: vocals.id }],
                },
            ],
        });
        const key = { serviceId: service.id, ministryId: music.id };

        // Set Vocals target override to 2 and manually assign Alice to Vocals
        await saveCoverage(context, key, { positionId: vocals.id, targetOverride: 2 });
        await addAssignment(context, key, { positionId: vocals.id, personId: alice.login.personId });

        const preview = await previewSingleScheduleAutoFill(context, key, queryOf(0));
        expect(preview).toMatchObject({
            scope: "single",
            month: null,
            service: { id: service.id, name: "Divine Service" },
            ministries: [{ ministryId: music.id, name: "Music" }],
            variant: 0,
            proposedCount: 2,
            unfilledCount: 0,
            skippedCount: 0,
        });
        expect(preview.proposals).toHaveLength(1);
        const proposedItems = preview.proposals[0]!.assignments;
        expect(proposedItems).toHaveLength(2);
        // Alice must NOT be picked for Keyboard or duplicated on Vocals
        expect(proposedItems.map((item) => item.personId)).not.toContain(alice.login.personId);
        expect(new Set(proposedItems.map((item) => item.personId))).toEqual(new Set([bob.login.personId, carol.login.personId]));
        expect(proposedItems.map((item) => item.positionId).toSorted()).toEqual([keyboard.id, vocals.id].toSorted());

        const applied = await applySingleScheduleAutoFill(context, key, { variant: 0, fingerprint: preview.fingerprint });
        expect(applied).toMatchObject({
            addedCount: 2,
            unfilledCount: 0,
            appliedSchedules: [{ serviceId: service.id, ministryId: music.id, addedCount: 2 }],
        });

        const schedule = await getSchedule(context, key);
        expect(schedule.status).toBe("draft");
        const vocalsPos = schedule.positions.find((p) => p.positionId === vocals.id)!;
        const keyboardPos = schedule.positions.find((p) => p.positionId === keyboard.id)!;
        expect(vocalsPos.target).toBe(2);
        expect(vocalsPos.targetOverride).toBe(2);
        expect(vocalsPos.vacancies).toBe(0);
        expect(vocalsPos.assignments).toHaveLength(2);
        expect(vocalsPos.assignments.map((a) => a.person?.personId)).toContain(alice.login.personId);
        expect(vocalsPos.assignments.every((a) => a.status === "draft")).toBe(true);
        expect(keyboardPos.vacancies).toBe(0);
        expect(keyboardPos.assignments).toHaveLength(1);
        expect(keyboardPos.assignments[0]!.status).toBe("draft");

        // No publication notifications or webhooks emitted
        expect(await queuedEmails()).toEqual([]);
        expect((await listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}))).data).toEqual([]);

        // One anonymized audit entry without personal names
        const logs = await db.auditLog.findMany({ where: { churchId: church.id, action: "schedule.autoFilled" } });
        expect(logs).toHaveLength(1);
        expect(logs[0]!.metadata).toEqual({
            scope: "single",
            serviceId: service.id,
            ministryIds: [music.id],
            scheduleCount: 1,
            assignmentCount: 2,
            unfilledCount: 0,
        });
        const text = JSON.stringify(logs[0]!.metadata);
        expect(text).not.toContain("Alice");
        expect(text).not.toContain("Bob");
        expect(text).not.toContain("Carol");
    });

    it("excludes guests, inactive links, people outside the Ministry, and people whose only Position was archived, while allowing implicit Positions and awaiting-Consent people", async () => {
        const { church, context } = await setupChurch(true);
        await updateChurch(context.actor, church.id, {
            dataProtectionContact: { name: "DPO", email: "dpo@example.com" },
        });
        await publishNotice(context, {});

        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const guitar = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });
        const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 3 });

        // Guest in Ministry
        await addMember(context, church, music.id, "Guest Singer", { guest: true });
        // Inactive Link in Ministry
        const inactiveMember = await addMember(context, church, music.id, "Inactive Singer");
        await updatePerson(context, inactiveMember.login.personId, { active: false });
        // Outside Ministry (just linked to Church)
        const outsider = await regularLogin({ name: "Church Outsider" });
        await linkLogin(outsider.login, church);
        // Specific mode restricted to Guitar, then Guitar is archived -> 0 active Positions -> excluded
        const archivedOnly = await addMember(context, church, music.id, "Archived Guitarist");
        await updateMinistryPersonPositions(context, music.id, archivedOnly.login.personId, {
            allPositions: false,
            positionIds: [guitar.id],
        });
        await archivePosition(context, music.id, guitar.id);
        // Active Ministry Person awaiting Consent (`consentState = "pending"`)
        const pendingConsent = await personWithoutLogin(church, { name: "Pending Singer", email: "pending@example.com" });
        await db.link.update({ where: { id: pendingConsent.link.id }, data: { consentState: "pending" } });
        await addMinistryPerson(context, music.id, { personId: pendingConsent.person.id });

        const service = await createService(context, {
            name: "Sabbath Worship",
            localDate: "2028-12-09",
            startTime: "10:30",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: vocals.id }] }],
        });
        const key = { serviceId: service.id, ministryId: music.id };

        const preview = await previewSingleScheduleAutoFill(context, key, queryOf(0));
        expect(preview.proposedCount).toBe(1);
        expect(preview.unfilledCount).toBe(2);
        expect(preview.proposals[0]!.assignments).toEqual([
            expect.objectContaining({
                positionId: vocals.id,
                personId: pendingConsent.person.id,
                personName: "Pending Singer",
                awaitingConsent: true,
                sameDayWarning: false,
            }),
        ]);
        expect(preview.unfilled).toEqual([
            expect.objectContaining({
                serviceId: service.id,
                ministryId: music.id,
                positionId: vocals.id,
                count: 2,
                reason: "allAssignedElsewhere",
            }),
        ]);

        // Applying creates the Draft with Pending Singer and emits zero consent e-mails
        const applied = await applySingleScheduleAutoFill(context, key, { variant: 0, fingerprint: preview.fingerprint });
        expect(applied.addedCount).toBe(1);
        expect(await queuedEmails()).toEqual([]);

        // Implicit Position Ministry: every active non-guest Ministry member qualifies
        const welcome = await createMinistry(context, { name: "Welcome", icon: "users", description: null });
        await addMinistryPerson(context, welcome.id, { personId: pendingConsent.person.id });
        const welcomeService = await createService(context, {
            name: "Afternoon Program",
            localDate: "2028-12-16",
            startTime: "16:00",
            endTime: "17:30",
            endsNextDay: false,
            ministries: [{ ministryId: welcome.id, positions: [{ positionId: implicitPositionId(welcome.id) }] }],
        });
        const implicitPreview = await previewSingleScheduleAutoFill(
            context,
            { serviceId: welcomeService.id, ministryId: welcome.id },
            queryOf(0),
        );
        expect(implicitPreview.proposedCount).toBe(1);
        expect(implicitPreview.proposals[0]!.assignments[0]).toMatchObject({
            positionId: implicitPositionId(welcome.id),
            positionName: null,
            personId: pendingConsent.person.id,
        });
    });

    it("does not count declined Assignments toward 90-day load or recency", async () => {
        const { church, context } = await setupChurch(false);
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const pos = implicitPositionId(music.id);

        const alice = await addMember(context, church, music.id, "Alice Declined");
        const bob = await addMember(context, church, music.id, "Bob Confirmed");

        const priorService = await createService(context, {
            name: "Prior Sabbath",
            localDate: "2028-12-02",
            startTime: "10:30",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos, coverageOverride: 2 }] }],
        });
        const priorKey = { serviceId: priorService.id, ministryId: music.id };
        await addAssignment(context, priorKey, { positionId: pos, personId: alice.login.personId });
        await addAssignment(context, priorKey, { positionId: pos, personId: bob.login.personId });
        const published = await publishSchedule(context, priorKey);
        const aliceAssignment = published.positions[0]!.assignments.find((a) => a.person?.personId === alice.login.personId)!;
        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });
        await respondToAssignment(aliceContext, priorKey, aliceAssignment.id, {
            response: "decline",
            publishedAt: published.publishedAt!.toISOString(),
        });

        const nextService = await createService(context, {
            name: "Next Sabbath",
            localDate: "2028-12-09",
            startTime: "10:30",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos, coverageOverride: 1 }] }],
        });
        const preview = await previewSingleScheduleAutoFill(context, { serviceId: nextService.id, ministryId: music.id }, queryOf(0));
        // Alice declined -> load 0; Bob still pending -> load 1 -> Alice must be chosen
        expect(preview.proposals[0]!.assignments).toEqual([expect.objectContaining({ personId: alice.login.personId })]);
    });

    it("handles same-day non-overlapping fallback and respects cross-Church/Church Unavailabilities and overlapping Services as hard constraints", async () => {
        const { church, context } = await setupChurch(false);
        const otherChurch = await createChurchRow({ slug: "other-church-autofill" });
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const sound = await createMinistry(context, { name: "Sound", icon: "users", description: null });
        const musicPos = implicitPositionId(music.id);
        const soundPos = implicitPositionId(sound.id);

        const alice = await addMember(context, church, music.id, "Alice SameDay");
        await linkLogin(alice.login, otherChurch);
        const bob = await addMember(context, church, music.id, "Bob Free");
        const carol = await addMember(context, church, music.id, "Carol Unavail");

        const sabbathSchool = await createService(context, {
            name: "Sabbath School",
            localDate: "2028-12-09",
            startTime: "09:00",
            endTime: "10:30",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: soundPos }] }],
        });
        const divine = await createService(context, {
            name: "Divine Service",
            localDate: "2028-12-09",
            startTime: "10:30",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: musicPos }] }],
        });
        const overlapping = await createService(context, {
            name: "Youth Room",
            localDate: "2028-12-09",
            startTime: "11:00",
            endTime: "12:30",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: soundPos }] }],
        });

        // Alice is in Sabbath School (same day, back-to-back); Carol has Church-recorded Unavailability
        await addAssignment(
            context,
            { serviceId: sabbathSchool.id, ministryId: sound.id },
            { positionId: soundPos, personId: alice.login.personId },
        );
        await createChurchUnavailability(context, carol.login.personId, {
            kind: "dates",
            startDate: "2028-12-09",
            endDate: "2028-12-09",
            reason: "Travel",
        });

        // Bob is free -> Bob is chosen over same-day Alice with sameDayWarning: false
        const divineKey = { serviceId: divine.id, ministryId: music.id };
        const avoidPreview = await previewSingleScheduleAutoFill(context, divineKey, queryOf(0));
        expect(avoidPreview.proposals[0]!.assignments).toEqual([
            expect.objectContaining({ personId: bob.login.personId, sameDayWarning: false }),
        ]);

        // Now put Bob in the overlapping Youth Room Service -> only same-day Alice is left -> Alice chosen with sameDayWarning: true
        await addAssignment(
            context,
            { serviceId: overlapping.id, ministryId: sound.id },
            { positionId: soundPos, personId: bob.login.personId },
        );
        const fallbackPreview = await previewSingleScheduleAutoFill(context, divineKey, queryOf(0));
        expect(fallbackPreview.proposals[0]!.assignments).toEqual([
            expect.objectContaining({ personId: alice.login.personId, sameDayWarning: true }),
        ]);

        // Now Alice registers a personal cross-Church Unavailability -> zero eligible candidates -> vacancy left open!
        await createMyUnavailability(alice.actor, {
            kind: "dates",
            startDate: "2028-12-09",
            endDate: "2028-12-09",
            reason: "Personal",
        });
        const openPreview = await previewSingleScheduleAutoFill(context, divineKey, queryOf(0));
        expect(openPreview.proposedCount).toBe(0);
        expect(openPreview.unfilledCount).toBe(1);
        expect(openPreview.unfilled).toEqual([
            expect.objectContaining({
                serviceId: divine.id,
                ministryId: music.id,
                positionId: musicPos,
                count: 1,
                reason: "noAvailableCandidates",
            }),
        ]);
    });

    it("reports exact skip reasons for alreadyPublished, serviceStarted, serviceCancelled, serviceTimePending, and positionNeedsReview", async () => {
        const { church, context } = await setupChurch(false);
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const guitar = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });
        const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 1 });
        const alice = await addMember(context, church, music.id, "Alice");

        // 1. alreadyPublished
        const pubSvc = await createService(context, {
            name: "Published Service",
            localDate: "2028-12-09",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: vocals.id, coverageOverride: 2 }] }],
        });
        await addAssignment(
            context,
            { serviceId: pubSvc.id, ministryId: music.id },
            { positionId: vocals.id, personId: alice.login.personId },
        );
        await publishSchedule(context, { serviceId: pubSvc.id, ministryId: music.id });
        const pubPreview = await previewSingleScheduleAutoFill(context, { serviceId: pubSvc.id, ministryId: music.id }, queryOf(0));
        expect(pubPreview.proposedCount).toBe(0);
        expect(pubPreview.skipped).toEqual([
            expect.objectContaining({ serviceId: pubSvc.id, ministryId: music.id, positionId: null, reason: "alreadyPublished" }),
        ]);

        // 2. serviceCancelled
        const cancelledSvc = await createService(context, {
            name: "Cancelled Service",
            localDate: "2028-12-16",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: vocals.id }] }],
        });
        await changeServiceStatus(context, cancelledSvc.id, "cancel");
        const cancelledPreview = await previewSingleScheduleAutoFill(
            context,
            { serviceId: cancelledSvc.id, ministryId: music.id },
            queryOf(0),
        );
        expect(cancelledPreview.proposedCount).toBe(0);
        expect(cancelledPreview.skipped).toEqual([expect.objectContaining({ serviceId: cancelledSvc.id, reason: "serviceCancelled" })]);

        // 3. serviceTimePending (DST ambiguous/skipped hour in America/New_York on 2028-11-05 01:30)
        await updateChurch(context.actor, church.id, { timeZone: "America/New_York" });
        const pendingSvc = await createService(context, {
            name: "DST Pending",
            localDate: "2028-11-05",
            startTime: "01:30",
            endTime: "03:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: vocals.id }] }],
        });
        const pendingPreview = await previewSingleScheduleAutoFill(context, { serviceId: pendingSvc.id, ministryId: music.id }, queryOf(0));
        expect(pendingPreview.proposedCount).toBe(0);
        expect(pendingPreview.skipped).toEqual([expect.objectContaining({ serviceId: pendingSvc.id, reason: "serviceTimePending" })]);

        // 4. positionNeedsReview (archiving Guitar marks its planned position needsReview while Vocals still fills)
        const reviewSvc = await createService(context, {
            name: "Review Service",
            localDate: "2028-12-23",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: guitar.id }, { positionId: vocals.id }] }],
        });
        await archivePosition(context, music.id, guitar.id);
        const reviewPreview = await previewSingleScheduleAutoFill(context, { serviceId: reviewSvc.id, ministryId: music.id }, queryOf(0));
        expect(reviewPreview.proposedCount).toBe(1);
        expect(reviewPreview.proposals[0]!.assignments).toEqual([
            expect.objectContaining({ positionId: vocals.id, personId: alice.login.personId }),
        ]);
        expect(reviewPreview.skipped).toEqual([
            expect.objectContaining({
                serviceId: reviewSvc.id,
                ministryId: music.id,
                positionId: guitar.id,
                positionName: "Guitar",
                reason: "positionNeedsReview",
            }),
        ]);

        // 5. serviceStarted
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2028-12-23T16:00:00Z"));
        const startedPreview = await previewSingleScheduleAutoFill(context, { serviceId: reviewSvc.id, ministryId: music.id }, queryOf(0));
        expect(startedPreview.proposedCount).toBe(0);
        expect(startedPreview.skipped).toEqual([expect.objectContaining({ serviceId: reviewSvc.id, reason: "serviceStarted" })]);
    });

    it("rejects stale previews with 409 SCHEDULE_PREVIEW_STALE and refreshed preview on concurrent Draft edit, publish, Unavailability, or Position change", async () => {
        const { church, context } = await setupChurch(false);
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 1 });
        const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 1 });
        const alice = await addMember(context, church, music.id, "Alice");
        const bob = await addMember(context, church, music.id, "Bob");

        const service = await createService(context, {
            name: "Sabbath",
            localDate: "2028-12-09",
            startTime: "10:30",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] }],
        });
        const key = { serviceId: service.id, ministryId: music.id };

        // Case A: changing a Person's Positions between preview and apply
        const preview1 = await previewSingleScheduleAutoFill(context, key, queryOf(0));
        await updateMinistryPersonPositions(context, music.id, alice.login.personId, {
            allPositions: false,
            positionIds: [vocals.id],
        });
        await expect(applySingleScheduleAutoFill(context, key, { variant: 0, fingerprint: preview1.fingerprint })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PREVIEW_STALE",
            details: { preview: { scope: "single", fingerprint: expect.any(String) } },
        });
        expect((await getSchedule(context, key)).status).toBe("absent");

        // Case B: adding an Unavailability between preview and apply
        const preview2 = await previewSingleScheduleAutoFill(context, key, queryOf(0));
        await createChurchUnavailability(context, bob.login.personId, {
            kind: "dates",
            startDate: "2028-12-09",
            endDate: "2028-12-09",
            reason: "Sick",
        });
        await expect(applySingleScheduleAutoFill(context, key, { variant: 0, fingerprint: preview2.fingerprint })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PREVIEW_STALE",
            details: { preview: { unfilledCount: 1, proposedCount: 1 } },
        });
        expect((await getSchedule(context, key)).status).toBe("absent");

        // Case C: editing the Draft between preview and apply
        const preview3 = await previewSingleScheduleAutoFill(context, key, queryOf(0));
        await addAssignment(context, key, { positionId: vocals.id, personId: alice.login.personId });
        await expect(applySingleScheduleAutoFill(context, key, { variant: 0, fingerprint: preview3.fingerprint })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PREVIEW_STALE",
            details: { preview: { proposedCount: 0 } },
        });

        // Case D: publishing the Schedule between preview and apply
        const preview4 = await previewSingleScheduleAutoFill(context, key, queryOf(0));
        await publishSchedule(context, key);
        await expect(applySingleScheduleAutoFill(context, key, { variant: 0, fingerprint: preview4.fingerprint })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PREVIEW_STALE",
            details: { preview: { skipped: [expect.objectContaining({ reason: "alreadyPublished" })] } },
        });
    });

    it("enforces authorization (allows Ministry leader, refuses other-Ministry leader, regular member, and Instance administrator) and supports variant alternatives", async () => {
        const { church, context } = await setupChurch(false);
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const sound = await createMinistry(context, { name: "Sound", icon: "users", description: null });
        const pos = implicitPositionId(music.id);

        const musicLeader = await addMember(context, church, music.id, "Music Leader");
        await nameMinistryLeader(context, music.id, { personId: musicLeader.login.personId });
        const soundLeader = await addMember(context, church, sound.id, "Sound Leader");
        await nameMinistryLeader(context, sound.id, { personId: soundLeader.login.personId });
        const member = await addMember(context, church, music.id, "Regular Member");
        await addMember(context, church, music.id, "Third Member");
        await addMember(context, church, music.id, "Fourth Member");

        const service = await createService(context, {
            name: "Sabbath",
            localDate: "2028-12-09",
            startTime: "10:30",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const key = { serviceId: service.id, ministryId: music.id };

        const musicLeaderCtx = await resolveChurchContext(musicLeader.actor, { id: church.id });
        const soundLeaderCtx = await resolveChurchContext(soundLeader.actor, { id: church.id });
        const memberCtx = await resolveChurchContext(member.actor, { id: church.id });
        const instanceAdminCtx = await resolveChurchContext((await instanceAdministrator()).actor, { id: church.id });

        // Refused actors
        await expect(previewSingleScheduleAutoFill(soundLeaderCtx, key, queryOf(0))).rejects.toMatchObject({ status: 403 });
        await expect(previewSingleScheduleAutoFill(memberCtx, key, queryOf(0))).rejects.toMatchObject({ status: 403 });
        await expect(previewSingleScheduleAutoFill(instanceAdminCtx, key, queryOf(0))).rejects.toMatchObject({ status: 403 });
        await expect(applySingleScheduleAutoFill(soundLeaderCtx, key, { variant: 0, fingerprint: "0".repeat(64) })).rejects.toMatchObject({
            status: 403,
        });
        await expect(applySingleScheduleAutoFill(instanceAdminCtx, key, { variant: 0, fingerprint: "0".repeat(64) })).rejects.toMatchObject(
            { status: 403 },
        );

        // Ministry leader succeeds and can generate another suggestion via variant
        const v0 = await previewSingleScheduleAutoFill(musicLeaderCtx, key, queryOf(0));
        let chosen = v0;
        for (let variant = 1; variant <= 10; variant++) {
            const alt = await previewSingleScheduleAutoFill(musicLeaderCtx, key, queryOf(variant));
            if (alt.proposals[0]!.assignments[0]!.personId !== v0.proposals[0]!.assignments[0]!.personId) {
                chosen = alt;
                break;
            }
        }
        expect(chosen.variant).toBeGreaterThan(0);
        const applied = await applySingleScheduleAutoFill(musicLeaderCtx, key, {
            variant: chosen.variant,
            fingerprint: chosen.fingerprint,
        });
        expect(applied.addedCount).toBe(1);
        const saved = await getSchedule(musicLeaderCtx, key);
        expect(saved.positions[0]!.assignments[0]!.person?.personId).toBe(chosen.proposals[0]!.assignments[0]!.personId);
    });

    it("computes canAutoFill on getSchedule and balances single-Schedule load across the full target month", async () => {
        const { church, context } = await setupChurch(false);
        await updateChurch(context.actor, church.id, { timeZone: "America/New_York" });
        const freshContext = await resolveChurchContext(context.actor, { id: church.id });
        const music = await createMinistry(freshContext, { name: "Music", icon: "users", description: null });
        const pos = implicitPositionId(music.id);

        const alice = await addMember(freshContext, church, music.id, "Alice Later");
        const bob = await addMember(freshContext, church, music.id, "Bob Free");

        // DST pending Service -> canAutoFill must be false even though canEdit is true and vacancies > 0
        const pendingSvc = await createService(freshContext, {
            name: "DST Pending",
            localDate: "2028-11-05",
            startTime: "01:30",
            endTime: "03:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const pendingSchedule = await getSchedule(freshContext, { serviceId: pendingSvc.id, ministryId: music.id });
        expect(pendingSchedule.canEdit).toBe(true);
        expect(pendingSchedule.canAutoFill).toBe(false);

        // Two resolved Services in the same target month (2028-12-09 and 2028-12-23):
        // Alice is already assigned later in the same month (Dec 23), so auto-filling Dec 9 individually must pick Bob!
        const earlySvc = await createService(freshContext, {
            name: "Early December",
            localDate: "2028-12-09",
            startTime: "10:00",
            endTime: "11:30",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const laterSvc = await createService(freshContext, {
            name: "Late December",
            localDate: "2028-12-23",
            startTime: "10:00",
            endTime: "11:30",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        await addAssignment(
            freshContext,
            { serviceId: laterSvc.id, ministryId: music.id },
            { positionId: pos, personId: alice.login.personId },
        );

        const earlyKey = { serviceId: earlySvc.id, ministryId: music.id };
        expect((await getSchedule(freshContext, earlyKey)).canAutoFill).toBe(true);

        const preview = await previewSingleScheduleAutoFill(freshContext, earlyKey, queryOf(0));
        expect(preview.proposals[0]!.assignments).toEqual([expect.objectContaining({ personId: bob.login.personId })]);

        await applySingleScheduleAutoFill(freshContext, earlyKey, { variant: 0, fingerprint: preview.fingerprint });
        // Once all vacancies are filled, canAutoFill becomes false
        expect((await getSchedule(freshContext, earlyKey)).canAutoFill).toBe(false);
    });
});

describe("Monthly Schedules auto-fill", () => {
    afterEach(() => vi.useRealTimers());

    it("prevents cross-Ministry starvation via global scarcity-first allocation and writes one anonymized monthly audit entry", async () => {
        const { church, context } = await setupChurch(false);
        const sound = await createMinistry(context, { name: "Sound", icon: "users", description: null });
        const welcome = await createMinistry(context, { name: "Welcome", icon: "users", description: null });
        const technician = await createPosition(context, sound.id, { name: "Technician", defaultCoverage: 1 });
        const greeter = await createPosition(context, welcome.id, { name: "Greeter", defaultCoverage: 1 });

        const alice = await addMember(context, church, sound.id, "Alice Tech");
        await addMinistryPerson(context, welcome.id, { personId: alice.login.personId });
        const bob = await addMember(context, church, welcome.id, "Bob Greeter");

        const sabbath = await createService(context, {
            name: "Sabbath Worship",
            localDate: "2028-12-09",
            startTime: "10:00",
            endTime: "11:30",
            endsNextDay: false,
            ministries: [
                { ministryId: sound.id, positions: [{ positionId: technician.id }] },
                { ministryId: welcome.id, positions: [{ positionId: greeter.id }] },
            ],
        });

        const preview = await previewMonthSchedulesAutoFill(context, monthQueryOf("2028-12"));
        expect(preview).toMatchObject({
            scope: "month",
            month: "2028-12",
            service: null,
            proposedCount: 2,
            unfilledCount: 0,
            skippedCount: 0,
        });

        const soundGroup = preview.proposals.find((g) => g.ministry.ministryId === sound.id)!;
        const welcomeGroup = preview.proposals.find((g) => g.ministry.ministryId === welcome.id)!;
        expect(soundGroup.assignments).toEqual([expect.objectContaining({ personId: alice.login.personId, positionId: technician.id })]);
        expect(welcomeGroup.assignments).toEqual([expect.objectContaining({ personId: bob.login.personId, positionId: greeter.id })]);

        const applied = await applyMonthSchedulesAutoFill(context, {
            month: "2028-12",
            variant: 0,
            fingerprint: preview.fingerprint,
        });
        expect(applied).toMatchObject({
            addedCount: 2,
            unfilledCount: 0,
            appliedSchedules: expect.arrayContaining([
                expect.objectContaining({ serviceId: sabbath.id, ministryId: sound.id, addedCount: 1 }),
                expect.objectContaining({ serviceId: sabbath.id, ministryId: welcome.id, addedCount: 1 }),
            ]),
        });

        const logs = await db.auditLog.findMany({ where: { churchId: church.id, action: "schedule.autoFilled" } });
        expect(logs).toHaveLength(1);
        expect(logs[0]!.metadata).toEqual({
            scope: "month",
            month: "2028-12",
            ministryIds: expect.arrayContaining([sound.id, welcome.id]),
            scheduleCount: 2,
            assignmentCount: 2,
            unfilledCount: 0,
        });
        const text = JSON.stringify(logs[0]!.metadata);
        expect(text).not.toContain("Alice");
        expect(text).not.toContain("Bob");
    });

    it("scopes a multi-Ministry leader to only their managed Ministries while honoring existing Assignments in non-managed Ministries", async () => {
        const { church, context } = await setupChurch(false);
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const sound = await createMinistry(context, { name: "Sound", icon: "users", description: null });
        const welcome = await createMinistry(context, { name: "Welcome", icon: "users", description: null });
        const musicPos = implicitPositionId(music.id);
        const soundPos = implicitPositionId(sound.id);
        const welcomePos = implicitPositionId(welcome.id);

        const leader = await regularLogin({ name: "Multi Leader" });
        await linkLogin(leader.login, church);
        await nameMinistryLeader(context, music.id, { personId: leader.login.personId });
        await nameMinistryLeader(context, sound.id, { personId: leader.login.personId });
        const leaderCtx = await resolveChurchContext(leader.actor, { id: church.id });

        const regularMember = await regularLogin({ name: "Plain Member" });
        await linkLogin(regularMember.login, church);
        const regularCtx = await resolveChurchContext(regularMember.actor, { id: church.id });
        const instanceAdminCtx = await resolveChurchContext((await instanceAdministrator()).actor, { id: church.id });

        const alice = await addMember(context, church, music.id, "Alice Shared");
        await addMinistryPerson(context, welcome.id, { personId: alice.login.personId });
        const bob = await addMember(context, church, music.id, "Bob Music");
        const carol = await addMember(context, church, sound.id, "Carol Sound");

        const sabbath = await createService(context, {
            name: "Sabbath",
            localDate: "2028-12-09",
            startTime: "10:00",
            endTime: "11:30",
            endsNextDay: false,
            ministries: [
                { ministryId: music.id, positions: [{ positionId: musicPos }] },
                { ministryId: sound.id, positions: [{ positionId: soundPos }] },
                { ministryId: welcome.id, positions: [{ positionId: welcomePos }] },
            ],
        });

        await addAssignment(
            context,
            { serviceId: sabbath.id, ministryId: welcome.id },
            { positionId: welcomePos, personId: alice.login.personId },
        );

        await expect(previewMonthSchedulesAutoFill(regularCtx, monthQueryOf("2028-12"))).rejects.toMatchObject({ status: 403 });
        await expect(previewMonthSchedulesAutoFill(instanceAdminCtx, monthQueryOf("2028-12"))).rejects.toMatchObject({ status: 403 });
        await expect(previewMonthSchedulesAutoFill(leaderCtx, monthQueryOf("2028-12", welcome.id))).rejects.toMatchObject({ status: 403 });

        const preview = await previewMonthSchedulesAutoFill(leaderCtx, monthQueryOf("2028-12"));
        expect(preview.ministries.map((m) => m.ministryId).toSorted()).toEqual([music.id, sound.id].toSorted());
        expect(preview.proposals.map((g) => g.ministry.ministryId).toSorted()).toEqual([music.id, sound.id].toSorted());
        const musicGroup = preview.proposals.find((g) => g.ministry.ministryId === music.id)!;
        const soundGroup = preview.proposals.find((g) => g.ministry.ministryId === sound.id)!;
        expect(musicGroup.assignments).toEqual([expect.objectContaining({ personId: bob.login.personId })]);
        expect(soundGroup.assignments).toEqual([expect.objectContaining({ personId: carol.login.personId })]);

        await applyMonthSchedulesAutoFill(leaderCtx, { month: "2028-12", variant: 0, fingerprint: preview.fingerprint });

        const welcomeSchedule = await getSchedule(context, { serviceId: sabbath.id, ministryId: welcome.id });
        expect(welcomeSchedule.positions[0]!.assignments.map((a) => a.person?.personId)).toEqual([alice.login.personId]);
    });

    it("handles mixed month states (past, cancelled, timePending, published, partial Draft, untouched future) and reports every skip reason", async () => {
        const { church, context } = await setupChurch(false);
        await updateChurch(context.actor, church.id, { timeZone: "America/New_York" });
        const freshContext = await resolveChurchContext(context.actor, { id: church.id });
        const music = await createMinistry(freshContext, { name: "Music", icon: "users", description: null });
        const pos = implicitPositionId(music.id);

        const alice = await addMember(freshContext, church, music.id, "Alice");
        const bob = await addMember(freshContext, church, music.id, "Bob");
        const carol = await addMember(freshContext, church, music.id, "Carol");

        const pastSvc = await createService(freshContext, {
            name: "Past Service",
            localDate: "2028-11-01",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const cancelledSvc = await createService(freshContext, {
            name: "Cancelled Service",
            localDate: "2028-11-04",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        await changeServiceStatus(freshContext, cancelledSvc.id, "cancel");
        const pendingSvc = await createService(freshContext, {
            name: "Pending Hours",
            localDate: "2028-11-05",
            startTime: "01:30",
            endTime: "03:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        const publishedSvc = await createService(freshContext, {
            name: "Published Service",
            localDate: "2028-11-11",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos, coverageOverride: 2 }] }],
        });
        await addAssignment(
            freshContext,
            { serviceId: publishedSvc.id, ministryId: music.id },
            { positionId: pos, personId: alice.login.personId },
        );
        await publishSchedule(freshContext, { serviceId: publishedSvc.id, ministryId: music.id });
        const partialSvc = await createService(freshContext, {
            name: "Partial Draft",
            localDate: "2028-11-18",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos, coverageOverride: 2 }] }],
        });
        await addAssignment(
            freshContext,
            { serviceId: partialSvc.id, ministryId: music.id },
            { positionId: pos, personId: alice.login.personId },
        );
        const untouchedSvc = await createService(freshContext, {
            name: "Untouched Future",
            localDate: "2028-11-25",
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos, coverageOverride: 1 }] }],
        });

        vi.useFakeTimers();
        vi.setSystemTime(new Date("2028-11-02T18:00:00Z"));

        const preview = await previewMonthSchedulesAutoFill(freshContext, monthQueryOf("2028-11", music.id));
        expect(preview.proposedCount).toBe(2);
        expect(preview.unfilledCount).toBe(0);
        expect(preview.skippedCount).toBe(4);
        expect(preview.skipped).toEqual([
            expect.objectContaining({ serviceId: pastSvc.id, reason: "serviceStarted" }),
            expect.objectContaining({ serviceId: cancelledSvc.id, reason: "serviceCancelled" }),
            expect.objectContaining({ serviceId: pendingSvc.id, reason: "serviceTimePending" }),
            expect.objectContaining({ serviceId: publishedSvc.id, reason: "alreadyPublished" }),
        ]);
        expect(preview.proposals.map((g) => g.service.id)).toEqual([partialSvc.id, untouchedSvc.id]);
        expect(preview.proposals[0]!.assignments).toHaveLength(1);
        expect([bob.login.personId, carol.login.personId]).toContain(preview.proposals[0]!.assignments[0]!.personId);
        expect(preview.proposals[1]!.assignments).toHaveLength(1);

        const applied = await applyMonthSchedulesAutoFill(freshContext, {
            month: "2028-11",
            ministryId: music.id,
            variant: 0,
            fingerprint: preview.fingerprint,
        });
        expect(applied.addedCount).toBe(2);

        const secondPreview = await previewMonthSchedulesAutoFill(freshContext, monthQueryOf("2028-11", music.id));
        expect(secondPreview.proposedCount).toBe(0);
        expect(secondPreview.unfilledCount).toBe(0);
        const zeroApplied = await applyMonthSchedulesAutoFill(freshContext, {
            month: "2028-11",
            ministryId: music.id,
            variant: 0,
            fingerprint: secondPreview.fingerprint,
        });
        expect(zeroApplied).toEqual({ appliedSchedules: [], addedCount: 0, unfilledCount: 0 });
    });

    it("prepares weekly Service series occurrences and rotates 3 equal candidates across 4 Sabbaths using 90-day lookback without consecutive Sabbaths", async () => {
        const { church, context } = await setupChurch(false);
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const pos = implicitPositionId(music.id);

        const alice = await addMember(context, church, music.id, "Alice");
        const bob = await addMember(context, church, music.id, "Bob");
        const carol = await addMember(context, church, music.id, "Carol");

        const priorSabbath = await createService(context, {
            name: "Prior Sabbath",
            localDate: "2028-11-25",
            startTime: "10:00",
            endTime: "11:30",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        await addAssignment(
            context,
            { serviceId: priorSabbath.id, ministryId: music.id },
            { positionId: pos, personId: alice.login.personId },
        );
        await publishSchedule(context, { serviceId: priorSabbath.id, ministryId: music.id });

        await createServiceSeries(context, {
            name: "Sabbath Worship",
            weekday: 6,
            effectiveStartDate: "2028-12-09",
            startTime: "10:00",
            endTime: "11:30",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });

        const preview = await previewMonthSchedulesAutoFill(context, monthQueryOf("2028-12", music.id));
        expect(preview.proposedCount).toBe(4);
        const picks = preview.proposals.map((g) => g.assignments[0]!.personId);
        expect(new Set(picks.slice(0, 2))).toEqual(new Set([bob.login.personId, carol.login.personId]));
        expect(picks[2]).toBe(alice.login.personId);
        const counts = new Map<string, number>();
        for (const id of picks) counts.set(id, (counts.get(id) ?? 0) + 1);
        expect([...counts.values()].toSorted()).toEqual([1, 1, 2]);
        for (let i = 1; i < picks.length; i++) {
            expect(picks[i]).not.toBe(picks[i - 1]);
        }
    });

    it("rejects concurrent cross-Ministry changes with 409 SCHEDULE_PREVIEW_STALE and commits zero partial changes", async () => {
        const { church, context } = await setupChurch(false);
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const sound = await createMinistry(context, { name: "Sound", icon: "users", description: null });
        const musicPos = implicitPositionId(music.id);
        const soundPos = implicitPositionId(sound.id);

        const alice = await addMember(context, church, music.id, "Alice");
        const bob = await addMember(context, church, sound.id, "Bob");

        const sabbath = await createService(context, {
            name: "Sabbath",
            localDate: "2028-12-09",
            startTime: "10:00",
            endTime: "11:30",
            endsNextDay: false,
            ministries: [
                { ministryId: music.id, positions: [{ positionId: musicPos }] },
                { ministryId: sound.id, positions: [{ positionId: soundPos }] },
            ],
        });

        const preview1 = await previewMonthSchedulesAutoFill(context, monthQueryOf("2028-12"));
        await createChurchUnavailability(context, bob.login.personId, {
            kind: "dates",
            startDate: "2028-12-09",
            endDate: "2028-12-09",
            reason: "Away",
        });
        await expect(
            applyMonthSchedulesAutoFill(context, { month: "2028-12", variant: 0, fingerprint: preview1.fingerprint }),
        ).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PREVIEW_STALE",
            details: { preview: { scope: "month", proposedCount: 1, unfilledCount: 1 } },
        });
        expect((await getSchedule(context, { serviceId: sabbath.id, ministryId: music.id })).status).toBe("absent");
        expect((await getSchedule(context, { serviceId: sabbath.id, ministryId: sound.id })).status).toBe("absent");

        const preview2 = await previewMonthSchedulesAutoFill(context, monthQueryOf("2028-12"));
        await addAssignment(
            context,
            { serviceId: sabbath.id, ministryId: music.id },
            { positionId: musicPos, personId: alice.login.personId },
        );
        await expect(
            applyMonthSchedulesAutoFill(context, { month: "2028-12", variant: 0, fingerprint: preview2.fingerprint }),
        ).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PREVIEW_STALE",
            details: { preview: { scope: "month", proposedCount: 0, unfilledCount: 1 } },
        });
    });
});
