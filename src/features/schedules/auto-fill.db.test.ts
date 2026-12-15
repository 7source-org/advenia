import { queuedEmails } from "@test/db/emails";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader, updateMinistryPersonPositions } from "@/features/ministries/service";
import { updatePerson } from "@/features/persons/service";
import { archivePosition, createPosition } from "@/features/positions/service";
import { publishNotice } from "@/features/privacy/service";
import { changeServiceStatus, createService } from "@/features/services/service";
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
import { singleAutoFillPreviewQuery } from "./schemas";
import {
    addAssignment,
    applySingleScheduleAutoFill,
    getSchedule,
    previewSingleScheduleAutoFill,
    publishSchedule,
    respondToAssignment,
    saveCoverage,
} from "./service";

const queryOf = (variant = 0) => singleAutoFillPreviewQuery.parse({ variant });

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
});
