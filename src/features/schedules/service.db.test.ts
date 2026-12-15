import { queuedEmails } from "@test/db/emails";
import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import {
    addMinistryPerson,
    createMinistry,
    deleteMinistry,
    nameMinistryLeader,
    removeMinistryLeader,
    updateMinistryPersonPositions,
} from "@/features/ministries/service";
import { createChurchUnavailability } from "@/features/unavailability/service";
import { updatePerson } from "@/features/persons/service";
import { archivePosition, createPosition, updatePosition } from "@/features/positions/service";
import {
    exportPersonData,
    giveOwnConsent,
    publishNotice,
    refuseOwnConsent,
    removePerson,
    revokeOwnConsent,
} from "@/features/privacy/service";
import {
    changeServiceStatus,
    createService,
    createServiceSeries,
    deleteService,
    getService,
    pauseServiceSeries,
    reconcileChurchServiceTimeZoneRules,
    resolveServiceTime,
    resumeServiceSeries,
    updateService,
    updateServiceSeries,
} from "@/features/services/service";
import { localHour } from "@/features/services/local-time";
import { implicitPositionId } from "@/features/services/plan";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { db } from "@/lib/db";
import { administeredChurch, instanceAdministrator, linkLogin, personWithoutLogin, regularLogin } from "@test/db/factories";
import { listSchedulesQuery, myAssignmentsQuery, scheduleCandidatesQuery } from "./schemas";
import {
    addAssignment,
    discardDraft,
    getSchedule,
    listMyAssignments,
    listScheduleCandidates,
    listSchedules,
    moveAssignment,
    previewMonthlyPublication,
    publishMonthSchedules,
    publishSchedule,
    removeAssignment,
    removeSchedule,
    respondToAssignment,
    saveCoverage,
} from "./service";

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
        expect((await listSchedules(leader, month("2028-12", welcome.id))).data).toEqual([]);
        await expect(getSchedule(leader, { ...key, ministryId: welcome.id })).rejects.toMatchObject({ status: 403 });
        const { context: other } = await administeredChurch();
        await expect(getSchedule(other, key)).rejects.toMatchObject({ status: 404 });
        const { actor } = await instanceAdministrator();
        const reader = await resolveChurchContext(actor, { id: church.id });
        expect(await getSchedule(reader, key)).toMatchObject({ id: null, status: "absent", canEdit: false });
        await expect(saveCoverage(reader, key, { positionId, targetOverride: 6 })).rejects.toMatchObject({ status: 403 });
    });
});

async function scheduleFixtures() {
    const setup = await fixtures();
    const { context, key, music, service } = setup;
    const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 2 });
    const vocals = await createPosition(context, music.id, { name: "Vocals", defaultCoverage: 1 });
    await updateService(context, service.id, {
        ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] }],
    });
    const leader = await regularLogin({ name: "Avery Leader" });
    await linkLogin(leader.login, setup.church);
    await nameMinistryLeader(context, music.id, { personId: leader.login.personId });
    const leaderContext = await resolveChurchContext(leader.actor, { id: setup.church.id });
    return { ...setup, key, keyboard, vocals, leader, leaderContext };
}

describe("Staffing a Draft", () => {
    it("suggests active people serving first and respects the People contact permissions", async () => {
        const { church, context, leaderContext, key, music } = await scheduleFixtures();
        const serving = await personWithoutLogin(church, { name: "Zoe Music", email: "zoe@example.com" });
        const guest = await personWithoutLogin(church, { name: "Ana Guest", email: "ana@example.com", guest: true });
        await personWithoutLogin(church, { name: "Inactive", active: false });
        const other = await administeredChurch();
        await personWithoutLogin(other.church, { name: "Other Church" });
        await addMinistryPerson(context, music.id, { personId: serving.person.id });

        const query = scheduleCandidatesQuery.parse({ pageSize: 2 });
        const [first, second] = await Promise.all([
            listScheduleCandidates(leaderContext, key, query),
            listScheduleCandidates(leaderContext, key, { ...query, page: 2 }),
        ]);
        expect(first.data[0]).toMatchObject({ personId: serving.person.id, serving: true, email: "zoe@example.com" });
        expect(first.data[1]).toMatchObject({ personId: guest.person.id, serving: false });
        expect(first.data[1]).not.toHaveProperty("email");
        expect(first.pagination.total).toBe(4);
        expect(second.data[0]?.name).toBe("Avery Leader");

        const results = await listScheduleCandidates(context, key, scheduleCandidatesQuery.parse({ search: "guest" }));
        expect(results.data).toMatchObject([{ personId: guest.person.id, email: "ana@example.com" }]);
    });

    it("prioritizes qualified Ministry people ahead of other Ministry people and non-Ministry people when positionId is given, keeping unavailable people last and never blocking manual add", async () => {
        const { church, context, leaderContext, key, music, service, keyboard, vocals } = await scheduleFixtures();
        const guitar = await createPosition(context, music.id, { name: "Guitar", defaultCoverage: 1 });

        const alice = await personWithoutLogin(church, { name: "ZAlice Any" });
        const bob = await personWithoutLogin(church, { name: "ZBob Keyboard" });
        const carol = await personWithoutLogin(church, { name: "ACarol Vocals" });
        const dave = await personWithoutLogin(church, { name: "ADave ArchivedGuitar" });
        const eve = await personWithoutLogin(church, { name: "AEve Outside" });
        const frank = await personWithoutLogin(church, { name: "AFrank UnavailableKeyboard" });

        for (const member of [alice, bob, carol, dave, frank]) {
            await addMinistryPerson(context, music.id, { personId: member.person.id });
        }
        await updateMinistryPersonPositions(context, music.id, bob.person.id, { allPositions: false, positionIds: [keyboard.id] });
        await updateMinistryPersonPositions(context, music.id, carol.person.id, { allPositions: false, positionIds: [vocals.id] });
        await updateMinistryPersonPositions(context, music.id, dave.person.id, { allPositions: false, positionIds: [guitar.id] });
        await updateMinistryPersonPositions(context, music.id, frank.person.id, { allPositions: false, positionIds: [keyboard.id] });
        await archivePosition(context, music.id, guitar.id);
        await createChurchUnavailability(context, frank.person.id, { kind: "dates", startDate: service.localDate });

        const namesFor = async (positionId?: string) =>
            (await listScheduleCandidates(leaderContext, key, scheduleCandidatesQuery.parse({ pageSize: 20, positionId }))).data.map(
                ({ name }) => name,
            );

        // With Keyboard positionId: (1) Alice & Bob (qualified) -> (2) Carol & Dave (other Positions / zero active) -> (3) non-Ministry (Eve, Admin, Leader) -> (last) Frank (unavailable)
        const ordered = await namesFor(keyboard.id);
        const indexOf = (name: string) => ordered.indexOf(name);
        expect(ordered.slice(0, 2)).toEqual(["ZAlice Any", "ZBob Keyboard"]);
        expect(ordered.slice(2, 4)).toEqual(["ACarol Vocals", "ADave ArchivedGuitar"]);
        expect(indexOf("ADave ArchivedGuitar")).toBeLessThan(indexOf("AEve Outside"));
        expect(ordered.at(-1)).toBe("AFrank UnavailableKeyboard");

        // Omitted positionId or implicit Position: all available active Ministry people share the top tier alphabetically
        const withoutPosition = await namesFor(undefined);
        expect(withoutPosition.slice(0, 4)).toEqual(["ACarol Vocals", "ADave ArchivedGuitar", "ZAlice Any", "ZBob Keyboard"]);
        expect(withoutPosition.at(-1)).toBe("AFrank UnavailableKeyboard");

        const withImplicit = await namesFor(implicitPositionId(music.id));
        expect(withImplicit.slice(0, 4)).toEqual(["ACarol Vocals", "ADave ArchivedGuitar", "ZAlice Any", "ZBob Keyboard"]);
        expect(withImplicit.at(-1)).toBe("AFrank UnavailableKeyboard");

        // Manual assignment never blocks adding Carol (Vocals-only) or Eve (non-Ministry) to Keyboard
        await expect(addAssignment(leaderContext, key, { personId: carol.person.id, positionId: keyboard.id })).resolves.toBeDefined();
        await expect(addAssignment(leaderContext, key, { personId: eve.person.id, positionId: keyboard.id })).resolves.toBeDefined();
    });

    it("creates a Draft on the first assignment, counts coverage and prevents duplicate places", async () => {
        const { church, context, leaderContext, leader, key, keyboard, vocals } = await scheduleFixtures();
        const guest = await personWithoutLogin(church, { name: "Ana Guest", email: "ana@example.com", guest: true });
        const inactive = await personWithoutLogin(church, { active: false });
        const other = await administeredChurch();
        const outsider = await personWithoutLogin(other.church);
        for (const personId of [inactive.person.id, outsider.person.id]) {
            await expect(addAssignment(leaderContext, key, { personId, positionId: keyboard.id })).rejects.toMatchObject({
                code: "SCHEDULE_PERSON_INELIGIBLE",
            });
        }
        expect((await getSchedule(context, key)).status).toBe("absent");
        const input = { personId: guest.person.id, positionId: keyboard.id };
        const concurrent = await Promise.all([addAssignment(leaderContext, key, input), addAssignment(leaderContext, key, input)]);
        expect(concurrent.map(({ id }) => id)).toEqual([concurrent[0]?.id, concurrent[0]?.id]);
        const guestAssignment = concurrent[0]!.positions[0]!.assignments[0]!;
        expect(concurrent[1]!.positions[0]!.assignments.map(({ id }) => id)).toEqual([guestAssignment.id]);
        expect((await getSchedule(leaderContext, key)).positions[0]).toMatchObject({
            positionId: keyboard.id,
            target: 2,
            vacancies: 1,
            excess: 0,
            assignments: [{ id: guestAssignment.id, awaitingConsent: true, person: { name: "Ana Guest" } }],
        });
        let draft = await addAssignment(leaderContext, key, { ...input, positionId: vocals.id });
        expect(draft.positions[1]?.assignments[0]?.person?.personId).toBe(guest.person.id);
        const self = { personId: leader.login.personId, positionId: vocals.id };
        draft = await addAssignment(leaderContext, key, self);
        expect(draft.positions[1]).toMatchObject({ positionId: vocals.id, vacancies: 0, excess: 1 });
        const selfAssignment = draft.positions[1]!.assignments.find(({ person }) => person?.personId === self.personId)!;
        await expect(moveAssignment(leaderContext, key, guestAssignment.id, { positionId: vocals.id })).rejects.toMatchObject({
            code: "SCHEDULE_ASSIGNMENT_DUPLICATE",
        });
        draft = await moveAssignment(leaderContext, key, selfAssignment.id, { positionId: keyboard.id }, draft.updatedAt);
        expect(draft.positions).toMatchObject([
            { vacancies: 0, excess: 0 },
            { vacancies: 0, excess: 0 },
        ]);
        draft = await removeAssignment(leaderContext, key, selfAssignment.id, draft.updatedAt);
        expect(draft.positions[0]).toMatchObject({ vacancies: 1, assignments: [{ person: { name: "Ana Guest" } }] });
        expect(draft.positions[0]!.assignments[0]!.person).not.toHaveProperty("email");
        expect((await getSchedule(context, key)).positions[0]!.assignments[0]!.person).toMatchObject({ email: "ana@example.com" });
    });
});

describe("Reviewing and discarding Drafts", () => {
    it("keeps overrides and people while applying inherited changes and retaining removed Position Assignments", async () => {
        const { context, key, keyboard, vocals } = await scheduleFixtures();
        const { person } = await personWithoutLogin(context.church, { name: "Casey Singer" });
        await saveCoverage(context, key, { positionId: keyboard.id, targetOverride: 4 });
        const staffed = await addAssignment(context, key, { personId: person.id, positionId: vocals.id });
        const assignmentId = staffed.positions[1]!.assignments[0]!.id;
        await updatePosition(context, key.ministryId, vocals.id, { defaultCoverage: 3 });
        await updatePosition(context, key.ministryId, keyboard.id, { defaultCoverage: 5 });
        expect((await getSchedule(context, key)).positions).toMatchObject([
            { positionId: keyboard.id, target: 4, targetOverride: 4 },
            { positionId: vocals.id, target: 3, targetOverride: null, assignments: [{ id: assignmentId }] },
        ]);
        await archivePosition(context, key.ministryId, vocals.id);
        expect(await getSchedule(context, key)).toMatchObject({ planNeedsReview: true, unresolvedAssignments: [] });
        await updateService(context, key.serviceId, {
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        const review = await getSchedule(context, key);
        expect(review).toMatchObject({
            planNeedsReview: false,
            unresolvedAssignments: [
                {
                    positionId: vocals.id,
                    name: "Vocals",
                    assignments: [{ id: assignmentId, person: { name: "Casey Singer" } }],
                },
            ],
        });
        const resolved = await moveAssignment(context, key, assignmentId, { positionId: keyboard.id }, review.updatedAt);
        expect(resolved).toMatchObject({ unresolvedAssignments: [], positions: [{ assignments: [{ id: assignmentId }], target: 4 }] });
    });

    it("requires acknowledgement before unlinking a Ministry, and creates a fresh Draft after discard", async () => {
        const { context, key, welcome, keyboard } = await scheduleFixtures();
        const { person } = await personWithoutLogin(context.church);
        const draft = await addAssignment(context, key, { personId: person.id, positionId: keyboard.id });
        const nav = [{ ministryId: welcome.id, positions: [{ positionId: implicitPositionId(welcome.id) }] }];
        await expect(updateService(context, key.serviceId, { ministries: nav })).rejects.toMatchObject({
            code: "SERVICE_DRAFT_DISCARD_REQUIRED",
            details: { draftIds: [draft.id] },
        });
        expect(await getSchedule(context, key)).toEqual(draft);
        await updateService(context, key.serviceId, { ministries: nav, discardDraftIds: [draft.id!] });
        await expect(getSchedule(context, key)).rejects.toMatchObject({ status: 404 });
        await updateService(context, key.serviceId, {
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        expect(await getSchedule(context, key)).toMatchObject({ status: "absent", positions: [{ assignments: [] }] });
        const replacement = await saveCoverage(context, key, { positionId: keyboard.id, targetOverride: 6 });
        expect(replacement.id).not.toBe(draft.id);
        await discardDraft(context, key, replacement.updatedAt);
        expect(await getSchedule(context, key)).toMatchObject({ status: "absent", positions: [{ target: 2 }] });
        await expect(
            saveCoverage(context, key, { positionId: keyboard.id, targetOverride: 4 }, replacement.updatedAt),
        ).rejects.toMatchObject({ status: 412 });
    });

    it("keeps Drafts through cancellation and logical pause, and deleting an occurrence keeps it suppressed", async () => {
        const { context, music, positionId } = await fixtures();
        const series = await createServiceSeries(context, {
            name: "Monthly plan",
            weekday: 6,
            effectiveStartDate: "2028-12-02",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
        });
        const before = await listSchedules(context, month("2028-12", music.id));
        const serviceId = before.data[0]!.service.id;
        const key = { serviceId, ministryId: music.id };
        const draft = await saveCoverage(context, key, { positionId, targetOverride: 6 });
        await changeServiceStatus(context, serviceId, "cancel");
        expect(await getSchedule(context, key)).toMatchObject({ id: draft.id, canEdit: false, service: { status: "cancelled" } });
        await changeServiceStatus(context, serviceId, "reopen");
        await pauseServiceSeries(context, series.id, { pauseDate: "2028-12-02" });
        await expect(getSchedule(context, key)).rejects.toMatchObject({ status: 404 });
        await resumeServiceSeries(context, series.id, { resumeDate: "2028-12-02" });
        expect(await getSchedule(context, key)).toMatchObject({ id: draft.id, canEdit: true });
        await deleteService(context, serviceId);
        expect((await listSchedules(context, month("2028-12", music.id))).data.some(({ service }) => service.id === serviceId)).toBe(false);
        await expect(getSchedule(context, key)).rejects.toMatchObject({ status: 404 });
    });
});

it("requires confirmation for each Draft affected by an inherited series plan change", async () => {
    const { context, music, positionId } = await fixtures();
    const series = await createServiceSeries(context, {
        name: "Weekly meeting",
        weekday: 6,
        effectiveStartDate: "2028-12-02",
        startTime: "09:00",
        endTime: "10:00",
        endsNextDay: false,
        ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
    });
    const plans = await listSchedules(context, month("2028-12", music.id));
    const keys = plans.data.slice(0, 2).map(({ service }) => ({ serviceId: service.id, ministryId: music.id }));
    const drafts = await Promise.all(keys.map((key) => saveCoverage(context, key, { positionId, targetOverride: 2 })));
    const draftIds = drafts.map(({ id }) => id!).toSorted();
    const input = { effectiveDate: "2028-12-02", ministries: [] };
    await expect(updateServiceSeries(context, series.id, { ...input, discardDraftIds: draftIds.slice(0, 1) })).rejects.toMatchObject({
        code: "SERVICE_DRAFT_DISCARD_REQUIRED",
        details: { draftIds },
    });
    expect((await getSchedule(context, keys[0]!)).id).toBe(drafts[0]?.id);
    await updateServiceSeries(context, series.id, { ...input, discardDraftIds: draftIds });
    await expect(getSchedule(context, keys[0]!)).rejects.toMatchObject({ status: 404 });
    await expect(getSchedule(context, keys[1]!)).rejects.toMatchObject({ status: 404 });
});

it("allows deleting a Ministry whose only Draft sits on a hidden paused series occurrence and discards it", async () => {
    const { context, welcome } = await fixtures();
    const { person } = await personWithoutLogin(context.church);
    const solo = await createMinistry(context, { name: "Solo", icon: "users", description: null });
    const positionId = implicitPositionId(solo.id);
    const series = await createServiceSeries(context, {
        name: "Paused series",
        weekday: 6,
        effectiveStartDate: "2028-12-02",
        startTime: "09:00",
        endTime: "10:00",
        endsNextDay: false,
        ministries: [
            { ministryId: solo.id, positions: [{ positionId }] },
            { ministryId: welcome.id, positions: [{ positionId: implicitPositionId(welcome.id) }] },
        ],
    });
    const plans = await listSchedules(context, month("2028-12", solo.id));
    const serviceId = plans.data[0]!.service.id;
    const key = { serviceId, ministryId: solo.id };
    const draft = await addAssignment(context, key, { personId: person.id, positionId });
    await pauseServiceSeries(context, series.id, { pauseDate: "2028-12-02" });

    await deleteMinistry(context, solo.id);

    const discarded = await db.schedule.findUnique({
        where: { id: draft.id! },
        select: { deletedAt: true, assignments: { select: { deletedAt: true } } },
    });
    expect(discarded?.deletedAt).not.toBeNull();
    expect(discarded?.assignments.every(({ deletedAt }) => deletedAt !== null)).toBe(true);

    await resumeServiceSeries(context, series.id, { resumeDate: "2028-12-02" });
    await expect(getSchedule(context, key)).rejects.toMatchObject({ status: 404 });
});

describe("Freeing future places when a Link ends", () => {
    afterEach(() => vi.useRealTimers());

    it("frees future places on deactivation while preserving other Churches and past Services, and keeps freed places vacant on reactivation", async () => {
        vi.setSystemTime(new Date("2028-11-01T12:00:00Z"));
        const { church, context, key, keyboard, vocals } = await scheduleFixtures();
        const pastService = await createService(context, {
            name: "November worship",
            localDate: "2028-11-10",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        const pastKey = { serviceId: pastService.id, ministryId: key.ministryId };

        const other = await administeredChurch();
        const otherMusic = await createMinistry(other.context, { name: "Music", icon: "users", description: null });
        const otherPos = implicitPositionId(otherMusic.id);
        const otherService = await createService(other.context, {
            name: "Other Church worship",
            localDate: "2028-12-31",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: otherMusic.id, positions: [{ positionId: otherPos, coverageOverride: 1 }] }],
        });
        const otherKey = { serviceId: otherService.id, ministryId: otherMusic.id };

        const member = await regularLogin({ name: "Jordan Player" });
        await linkLogin(member.login, church);
        await linkLogin(member.login, other.church);

        await addAssignment(context, pastKey, { personId: member.login.personId, positionId: keyboard.id });
        const futureDraft = await addAssignment(context, key, { personId: member.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: member.login.personId, positionId: vocals.id });
        await addAssignment(other.context, otherKey, { personId: member.login.personId, positionId: otherPos });

        // Advance time past the November Service while December remains in the future.
        vi.setSystemTime(new Date("2028-12-01T12:00:00Z"));

        await updatePerson(context, member.login.personId, { active: false });

        const afterDeactivate = await getSchedule(context, key);
        expect(afterDeactivate.updatedAt.getTime()).toBeGreaterThan(futureDraft.updatedAt.getTime());
        expect(afterDeactivate.positions).toMatchObject([
            { positionId: keyboard.id, target: 2, vacancies: 2, assignments: [] },
            { positionId: vocals.id, target: 1, vacancies: 1, assignments: [] },
        ]);
        // Past Service retains its Assignment.
        expect((await getSchedule(context, pastKey)).positions[0]?.assignments).toHaveLength(1);
        // Other Church's future Assignment stays intact.
        expect((await getSchedule(other.context, otherKey)).positions[0]).toMatchObject({
            vacancies: 0,
            assignments: [{ person: { personId: member.login.personId } }],
        });

        // Reactivating makes the Person eligible again, without restoring freed places.
        await updatePerson(context, member.login.personId, { active: true });
        expect((await getSchedule(context, key)).positions[0]).toMatchObject({ vacancies: 2, assignments: [] });
        const refilled = await addAssignment(context, key, { personId: member.login.personId, positionId: keyboard.id });
        expect(refilled.positions[0]).toMatchObject({ vacancies: 1, assignments: [{ person: { personId: member.login.personId } }] });
    });

    it("frees future places when consent refusal or revocation deactivates the Link", async () => {
        const { church, context, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, {
            dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
        });
        const notice = await publishNotice(context, {});
        const answer = { version: notice.number, language: "pt-BR" as const };

        const refuser = await regularLogin({ name: "Refusing Member" });
        const revoker = await regularLogin({ name: "Revoking Member" });
        await linkLogin(refuser.login, church);
        await linkLogin(revoker.login, church);
        await giveOwnConsent(revoker.actor, church.id, answer);

        await addAssignment(context, key, { personId: refuser.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: revoker.login.personId, positionId: vocals.id });

        await refuseOwnConsent(refuser.actor, church.id, answer);
        await revokeOwnConsent(revoker.actor, church.id);

        expect((await getSchedule(context, key)).positions).toMatchObject([
            { positionId: keyboard.id, vacancies: 2, assignments: [] },
            { positionId: vocals.id, vacancies: 1, assignments: [] },
        ]);
    });

    it("frees future places on privacy removal while isolating other Churches and detaching past Assignments", async () => {
        vi.setSystemTime(new Date("2028-11-01T12:00:00Z"));
        const { church, context, key, keyboard } = await scheduleFixtures();
        const pastService = await createService(context, {
            name: "Past worship",
            localDate: "2028-11-10",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        const pastKey = { serviceId: pastService.id, ministryId: key.ministryId };

        const other = await administeredChurch();
        const otherMusic = await createMinistry(other.context, { name: "Music", icon: "users", description: null });
        const otherPos = implicitPositionId(otherMusic.id);
        const otherService = await createService(other.context, {
            name: "Other worship",
            localDate: "2028-12-31",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: otherMusic.id, positions: [{ positionId: otherPos, coverageOverride: 1 }] }],
        });
        const otherKey = { serviceId: otherService.id, ministryId: otherMusic.id };

        const member = await regularLogin({ name: "Morgan Departing" });
        await linkLogin(member.login, church);
        await linkLogin(member.login, other.church);

        await addAssignment(context, pastKey, { personId: member.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: member.login.personId, positionId: keyboard.id });
        await addAssignment(other.context, otherKey, { personId: member.login.personId, positionId: otherPos });

        vi.setSystemTime(new Date("2028-12-01T12:00:00Z"));

        await removePerson(context, member.login.personId, { confirmation: "Morgan Departing" });

        expect((await getSchedule(context, key)).positions[0]).toMatchObject({ vacancies: 2, assignments: [] });
        expect((await getSchedule(context, pastKey)).positions[0]).toMatchObject({
            vacancies: 1,
            assignments: [{ person: null, awaitingConsent: false }],
        });
        expect((await getSchedule(other.context, otherKey)).positions[0]).toMatchObject({
            vacancies: 0,
            assignments: [{ person: { personId: member.login.personId } }],
        });
    });

    it("leaves no active future Assignment when an Assignment write races with deactivation or removal", async () => {
        const { church, context, key, keyboard, vocals } = await scheduleFixtures();
        const deactivated = await personWithoutLogin(church, { name: "Race Deactivate", email: "race-deactivate@example.com" });
        const removed = await personWithoutLogin(church, { name: "Race Remove", email: "race-remove@example.com" });
        const moving = await personWithoutLogin(church, { name: "Race Move", email: "race-move@example.com" });
        const initial = await addAssignment(context, key, { personId: moving.person.id, positionId: keyboard.id });
        const movingAssignmentId = initial.positions[0]!.assignments[0]!.id;

        const rejectedCode = (result: PromiseSettledResult<unknown>) =>
            result.status === "rejected" && result.reason instanceof Error && "code" in result.reason ? result.reason.code : null;

        const [addVsDeactivate, deactivateOutcome] = await Promise.allSettled([
            addAssignment(context, key, { personId: deactivated.person.id, positionId: keyboard.id }),
            updatePerson(context, deactivated.person.id, { active: false }),
        ]);
        expect(deactivateOutcome.status).toBe("fulfilled");
        expect([null, "SCHEDULE_PERSON_INELIGIBLE"]).toContain(rejectedCode(addVsDeactivate));

        const [addVsRemove, removeOutcome] = await Promise.allSettled([
            addAssignment(context, key, { personId: removed.person.id, positionId: vocals.id }),
            removePerson(context, removed.person.id, { confirmation: "Race Remove" }),
        ]);
        expect(removeOutcome.status).toBe("fulfilled");
        expect([null, "SCHEDULE_PERSON_INELIGIBLE"]).toContain(rejectedCode(addVsRemove));

        const [moveVsDeactivate, moveDeactivateOutcome] = await Promise.allSettled([
            moveAssignment(context, key, movingAssignmentId, { positionId: vocals.id }),
            updatePerson(context, moving.person.id, { active: false }),
        ]);
        expect(moveDeactivateOutcome.status).toBe("fulfilled");
        expect([null, "SCHEDULE_ASSIGNMENT_NOT_FOUND"]).toContain(rejectedCode(moveVsDeactivate));

        const final = await getSchedule(context, key);
        expect(final.positions).toMatchObject([
            { positionId: keyboard.id, vacancies: 2, assignments: [] },
            { positionId: vocals.id, vacancies: 1, assignments: [] },
        ]);
    });
});

describe("Publishing a Schedule and opening the Church month", () => {
    afterEach(() => vi.useRealTimers());

    it("enforces publication blockers and allows publishing under-target and over-target Drafts", async () => {
        vi.setSystemTime(new Date("2028-11-01T12:00:00Z"));
        const { church, context, key, keyboard, vocals } = await scheduleFixtures();
        const alice = await personWithoutLogin(church, { name: "Alice Keys", email: "alice@example.com" });
        const bob = await personWithoutLogin(church, { name: "Bob Vocals", email: "bob@example.com" });
        const carol = await personWithoutLogin(church, { name: "Carol Vocals", email: "carol@example.com" });

        // Absent schedule cannot publish.
        expect(await getSchedule(context, key)).toMatchObject({ canPublish: false, publishBlockers: ["noAssignments"] });
        await expect(publishSchedule(context, key)).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_NOT_PUBLISHABLE",
            details: { blockers: ["noAssignments"] },
        });

        // Empty Draft (target override only) cannot publish.
        await saveCoverage(context, key, { positionId: keyboard.id, targetOverride: 3 });
        await expect(publishSchedule(context, key)).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_NOT_PUBLISHABLE",
            details: { blockers: ["noAssignments"] },
        });

        // Add one person to Vocals and archive Vocals -> planNeedsReview blocks publication.
        const staffed = await addAssignment(context, key, { personId: bob.person.id, positionId: vocals.id });
        const vocalsAssignmentId = staffed.positions[1]!.assignments[0]!.id;
        await archivePosition(context, key.ministryId, vocals.id);
        expect(await getSchedule(context, key)).toMatchObject({
            canPublish: false,
            publishBlockers: ["planNeedsReview"],
        });
        await expect(publishSchedule(context, key)).rejects.toMatchObject({
            code: "SCHEDULE_NOT_PUBLISHABLE",
            details: { blockers: ["planNeedsReview"] },
        });

        // Removing Vocals from Service plan clears planNeedsReview, leaving unresolvedAssignments.
        await updateService(context, key.serviceId, {
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        expect(await getSchedule(context, key)).toMatchObject({
            canPublish: false,
            publishBlockers: ["unresolvedAssignments"],
        });
        await expect(publishSchedule(context, key)).rejects.toMatchObject({
            code: "SCHEDULE_NOT_PUBLISHABLE",
            details: { blockers: ["unresolvedAssignments"] },
        });

        // Move Bob to Keyboard (under-target: 1/3) and cancel Service -> serviceCancelled blocks.
        await moveAssignment(context, key, vocalsAssignmentId, { positionId: keyboard.id });
        await changeServiceStatus(context, key.serviceId, "cancel");
        expect(await getSchedule(context, key)).toMatchObject({
            canPublish: false,
            publishBlockers: ["serviceCancelled"],
        });
        await changeServiceStatus(context, key.serviceId, "reopen");

        // Unresolved time on another Service blocks publication.
        await updateChurch(context.actor, church.id, { timeZone: "America/New_York" });
        const pendingTime = await createService(context, {
            name: "DST fallback",
            localDate: "2028-11-05",
            startTime: "01:30",
            endTime: "02:30",
            endsNextDay: false,
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        const pendingKey = { serviceId: pendingTime.id, ministryId: key.ministryId };
        await addAssignment(context, pendingKey, { personId: alice.person.id, positionId: keyboard.id });
        expect(await getSchedule(context, pendingKey)).toMatchObject({
            canPublish: false,
            publishBlockers: ["serviceTimePending"],
        });
        await expect(publishSchedule(context, pendingKey)).rejects.toMatchObject({
            code: "SCHEDULE_NOT_PUBLISHABLE",
            details: { blockers: ["serviceTimePending"] },
        });

        // Publish under-target Draft (1 person for target 3).
        const underTarget = await publishSchedule(context, key);
        expect(underTarget).toMatchObject({
            status: "published",
            canEdit: true,
            canDiscard: false,
            canRemove: true,
            canPublish: false,
            publishBlockers: [],
            positions: [{ positionId: keyboard.id, target: 3, vacancies: 2, excess: 0, assignments: [{ status: "pending" }] }],
        });

        // Publish over-target Draft (3 people for target 2).
        const second = await createService(context, {
            name: "Over-target worship",
            localDate: "2028-12-23",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        const secondKey = { serviceId: second.id, ministryId: key.ministryId };
        await addAssignment(context, secondKey, { personId: alice.person.id, positionId: keyboard.id });
        await addAssignment(context, secondKey, { personId: bob.person.id, positionId: keyboard.id });
        await addAssignment(context, secondKey, { personId: carol.person.id, positionId: keyboard.id });
        const overTarget = await publishSchedule(context, secondKey);
        expect(overTarget).toMatchObject({
            status: "published",
            positions: [{ positionId: keyboard.id, target: 2, vacancies: 0, excess: 1 }],
        });
    });

    it("moves Assignments to pending, requests consent where applicable, records one publication on retries and races", async () => {
        const { church, context, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, {
            dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
        });
        const notice = await publishNotice(context, {});

        const consented = await regularLogin({ name: "Consented Player", email: "consented@example.com" });
        await linkLogin(consented.login, church);
        await giveOwnConsent(consented.actor, church.id, { version: notice.number, language: "pt-BR" });

        const awaiting = await personWithoutLogin(church, { name: "Awaiting Singer", email: "awaiting@example.com" });

        const firstDraft = await addAssignment(context, key, { personId: consented.login.personId, positionId: keyboard.id });
        const draft = await addAssignment(context, key, { personId: awaiting.person.id, positionId: vocals.id });

        // Stale expectedUpdatedAt is rejected with 412 before publishing.
        await expect(publishSchedule(context, key, firstDraft.updatedAt)).rejects.toMatchObject({ status: 412 });

        // Concurrent publications produce one published Schedule and one audit record.
        const [first, second] = await Promise.all([publishSchedule(context, key), publishSchedule(context, key)]);
        const retried = await publishSchedule(context, key);

        expect(first.id).toBe(draft.id);
        expect(second.id).toBe(first.id);
        expect(retried.id).toBe(first.id);
        expect(first.status).toBe("published");
        expect(first.publishedAt).toEqual(second.publishedAt);
        expect(retried.publishedAt).toEqual(first.publishedAt);
        expect(first.positions[0]?.assignments[0]).toMatchObject({ status: "pending", awaitingConsent: false });
        expect(first.positions[1]?.assignments[0]).toMatchObject({ status: "pending", awaitingConsent: true });

        // Single schedule.publish audit log with notification IDs and no personal values.
        const logs = await db.auditLog.findMany({ where: { churchId: church.id, action: "schedule.publish" } });
        expect(logs).toHaveLength(1);
        expect(logs[0]?.metadata).toMatchObject({
            serviceId: key.serviceId,
            ministryId: key.ministryId,
            personIds: expect.arrayContaining([consented.login.personId, awaiting.person.id]),
            awaitingConsentPersonIds: [awaiting.person.id],
        });
        expect(JSON.stringify(logs[0]?.metadata)).not.toContain("Awaiting Singer");
        expect(JSON.stringify(logs[0]?.metadata)).not.toContain("awaiting@example.com");

        // Consent request sent once for the awaiting person and not for the consented person.
        const consentEmails = (await queuedEmails()).filter((job) => job.template === "consent-request");
        expect(consentEmails).toHaveLength(1);
        expect(consentEmails[0]?.to).toBe("awaiting@example.com");
    });

    it("enforces role-scoped visibility, Ministry filtering, contact omission, consent masking and privacy removal", async () => {
        vi.setSystemTime(new Date("2028-11-01T12:00:00Z"));
        const { church, context, leaderContext, key, music, welcome, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, {
            dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
        });
        const notice = await publishNotice(context, {});

        // Add Welcome to the same Service and create a private Welcome Draft.
        await updateService(context, key.serviceId, {
            ministries: [
                { ministryId: music.id, positions: [{ positionId: keyboard.id }, { positionId: vocals.id }] },
                { ministryId: welcome.id, positions: [{ positionId: implicitPositionId(welcome.id) }] },
            ],
        });
        const welcomeKey = { serviceId: key.serviceId, ministryId: welcome.id };

        const member = await regularLogin({ name: "Ordinary Member", email: "member@example.com" });
        const welcomeLeader = await regularLogin({ name: "Welcome Leader", email: "wleader@example.com" });
        const awaitingLogin = await regularLogin({ name: "Pending Consent", email: "pending@example.com" });
        const consentedLogin = await regularLogin({ name: "Ready Player", email: "ready@example.com" });
        const departing = await regularLogin({ name: "Removed Historical", email: "removed@example.com" });
        await Promise.all([
            linkLogin(member.login, church),
            linkLogin(welcomeLeader.login, church),
            linkLogin(awaitingLogin.login, church),
            linkLogin(consentedLogin.login, church),
            linkLogin(departing.login, church),
        ]);
        await nameMinistryLeader(context, welcome.id, { personId: welcomeLeader.login.personId });
        await giveOwnConsent(consentedLogin.actor, church.id, { version: notice.number, language: "pt-BR" });

        // Past published Service for privacy removal check.
        const pastService = await createService(context, {
            name: "November published",
            localDate: "2028-11-10",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }] }],
        });
        const pastKey = { serviceId: pastService.id, ministryId: music.id };
        await addAssignment(context, pastKey, { personId: departing.login.personId, positionId: keyboard.id });
        await publishSchedule(context, pastKey);

        // Future Music Schedule (published) and Welcome Schedule (Draft only).
        await addAssignment(context, key, { personId: awaitingLogin.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: consentedLogin.login.personId, positionId: vocals.id });
        await publishSchedule(context, key);
        await addAssignment(context, welcomeKey, { personId: member.login.personId, positionId: implicitPositionId(welcome.id) });

        // Advance time past November and remove departing person.
        vi.setSystemTime(new Date("2028-12-01T12:00:00Z"));
        await removePerson(context, departing.login.personId, { confirmation: "Removed Historical" });

        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        const welcomeLeaderContext = await resolveChurchContext(welcomeLeader.actor, { id: church.id });
        const awaitingContext = await resolveChurchContext(awaitingLogin.actor, { id: church.id });
        const instanceAdmin = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instanceAdmin.actor, { id: church.id });

        // Member sees only published Music Schedule, never Welcome's private Draft.
        const memberMonth = await listSchedules(memberContext, month("2028-12"));
        expect(memberMonth.data).toHaveLength(1);
        expect(memberMonth.data[0]?.ministries).toEqual([{ ministryId: music.id, name: "Music", status: "published" }]);
        expect((await listSchedules(memberContext, month("2028-12", welcome.id))).data).toEqual([]);
        await expect(getSchedule(memberContext, welcomeKey)).rejects.toMatchObject({ status: 403 });

        // General viewers (member, other Ministry leader, Instance admin) see consent-masked placeholder without identifying data and omit contacts.
        for (const viewer of [memberContext, welcomeLeaderContext, instanceContext]) {
            const view = await getSchedule(viewer, key);
            expect(view.status).toBe("published");
            expect(view.canEdit).toBe(false);
            expect(view.positions[0]?.assignments[0]).toMatchObject({ person: null, awaitingConsent: true, status: "pending" });
            expect(view.positions[1]?.assignments[0]).toMatchObject({
                person: { personId: consentedLogin.login.personId, name: "Ready Player" },
                awaitingConsent: false,
                status: "pending",
            });
            expect(view.positions[1]?.assignments[0]?.person).not.toHaveProperty("email");
            expect(view.positions[1]?.assignments[0]?.person).not.toHaveProperty("phone");
        }

        // The awaiting person themselves, the responsible Music leader and the Church admin see the name.
        for (const authorizedViewer of [awaitingContext, leaderContext, context]) {
            const view = await getSchedule(authorizedViewer, key);
            expect(view.positions[0]?.assignments[0]).toMatchObject({
                person: { personId: awaitingLogin.login.personId, name: "Pending Consent" },
                awaitingConsent: true,
            });
        }
        // Admin still sees contact on published Schedule; the person themselves does not see other people's contacts.
        expect((await getSchedule(context, key)).positions[1]?.assignments[0]?.person).toMatchObject({ email: "ready@example.com" });
        expect((await getSchedule(awaitingContext, key)).positions[1]?.assignments[0]?.person).not.toHaveProperty("email");

        // Privacy-removed person on past published Schedule has no identity.
        const pastView = await getSchedule(memberContext, pastKey);
        expect(pastView.positions[0]?.assignments[0]).toMatchObject({ person: null, awaitingConsent: false, status: "pending" });
    });

    it("protects a Service with a published Schedule from series edits, pauses, deletion, Ministry removal and Church zone changes, and frees vacated places", async () => {
        vi.setSystemTime(new Date("2028-11-01T12:00:00Z"));
        const { church, context, music, welcome } = await fixtures();
        const keyboard = await createPosition(context, music.id, { name: "Keyboard", defaultCoverage: 2 });
        const welcomePos = implicitPositionId(welcome.id);
        const player = await personWithoutLogin(church, { name: "Sam Pianist", email: "sam@example.com" });

        const series = await createServiceSeries(context, {
            name: "Sabbath worship",
            weekday: 6,
            effectiveStartDate: "2028-12-02",
            startTime: "09:00",
            endTime: "10:30",
            endsNextDay: false,
            ministries: [
                { ministryId: music.id, positions: [{ positionId: keyboard.id }] },
                { ministryId: welcome.id, positions: [{ positionId: welcomePos }] },
            ],
        });
        const december = await listSchedules(context, month("2028-12", music.id));
        const firstService = december.data[0]!.service;
        const secondService = december.data[1]!.service;
        const firstKey = { serviceId: firstService.id, ministryId: music.id };

        await addAssignment(context, firstKey, { personId: player.person.id, positionId: keyboard.id });
        await publishSchedule(context, firstKey);

        // Inherited series edit changes the second occurrence, leaves the published first occurrence protected.
        await updateServiceSeries(context, series.id, {
            effectiveDate: "2028-12-02",
            name: "Renamed worship",
            startTime: "10:00",
            endTime: "11:30",
        });
        expect((await getSchedule(context, firstKey)).service).toMatchObject({ name: "Sabbath worship", startTime: "09:00" });
        expect((await getSchedule(context, { serviceId: secondService.id, ministryId: music.id })).service).toMatchObject({
            name: "Renamed worship",
            startTime: "10:00",
        });

        // Series pause hides unpublished second occurrence, leaves published first occurrence visible.
        await pauseServiceSeries(context, series.id, { pauseDate: "2028-12-02" });
        expect((await getSchedule(context, firstKey)).status).toBe("published");
        await expect(getSchedule(context, { serviceId: secondService.id, ministryId: music.id })).rejects.toMatchObject({ status: 404 });
        await resumeServiceSeries(context, series.id, { resumeDate: "2028-12-02" });

        // Church time zone change updates unpublished series occurrence, preserves published Service's stored time zone.
        const originalZone = firstService.timeZone;
        const newZone = originalZone === "UTC" ? "America/Sao_Paulo" : "UTC";
        await updateChurch(context.actor, church.id, { timeZone: newZone });
        expect((await getSchedule(context, firstKey)).service.timeZone).toBe(originalZone);
        expect((await getSchedule(context, { serviceId: secondService.id, ministryId: music.id })).service.timeZone).toBe(newZone);

        // Archiving or renaming the Position preserves communicated Positions AND leaves the published Service's plan untouched (while propagating to the unpublished occurrence).
        const publishedBeforePositionChange = await getSchedule(context, firstKey);
        await updatePosition(context, music.id, keyboard.id, { name: "Grand Piano", defaultCoverage: 4 });
        await archivePosition(context, music.id, keyboard.id);
        const publishedAfterPositionChange = await getSchedule(context, firstKey);
        expect(publishedAfterPositionChange.updatedAt).toEqual(publishedBeforePositionChange.updatedAt);
        expect(publishedAfterPositionChange.positions).toMatchObject([
            { positionId: keyboard.id, name: "Keyboard", target: 2, vacancies: 1 },
        ]);
        expect(await getService(context, firstService.id)).toMatchObject({
            planStatus: "ready",
            ministries: expect.arrayContaining([
                expect.objectContaining({
                    ministryId: music.id,
                    needsReview: false,
                    positions: [expect.objectContaining({ positionId: keyboard.id, coverage: 2, needsReview: false })],
                }),
            ]),
        });
        expect(await getService(context, secondService.id)).toMatchObject({
            planStatus: "needsReview",
            ministries: expect.arrayContaining([
                expect.objectContaining({
                    ministryId: music.id,
                    needsReview: true,
                    positions: [expect.objectContaining({ positionId: keyboard.id, coverage: 4, needsReview: true })],
                }),
            ]),
        });

        // Deleting the Service or removing the published Ministry is blocked; removing the unpublished Ministry succeeds.
        await expect(deleteService(context, firstService.id)).rejects.toMatchObject({
            status: 409,
            code: "SERVICE_HAS_PUBLISHED_SCHEDULE",
        });
        await expect(
            updateService(context, firstService.id, {
                ministries: [{ ministryId: welcome.id, positions: [{ positionId: welcomePos }] }],
            }),
        ).rejects.toMatchObject({
            status: 409,
            code: "SERVICE_MINISTRY_HAS_PUBLISHED_SCHEDULE",
        });
        await updateService(context, firstService.id, {
            ministries: [{ ministryId: music.id, positions: [{ positionId: keyboard.id }] }],
        });

        // Deactivating the Link frees the future published place while keeping the Schedule published with vacancies.
        await updatePerson(context, player.person.id, { active: false });
        expect(await getSchedule(context, firstKey)).toMatchObject({
            status: "published",
            positions: [{ positionId: keyboard.id, target: 2, vacancies: 2, assignments: [] }],
        });
    });
});

describe("Previewing and publishing ready monthly Drafts", () => {
    afterEach(() => vi.useRealTimers());

    async function novemberMonthFixtures() {
        vi.setSystemTime(new Date("2028-10-15T12:00:00Z"));
        const { church, context } = await administeredChurch();
        await updateChurch(context.actor, church.id, {
            timeZone: "America/New_York",
            dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
        });
        await publishNotice(context, {});
        const refreshed = await resolveChurchContext(context.actor, { id: church.id });
        const music = await createMinistry(refreshed, { name: "Music", icon: "users", description: null });
        const pos = implicitPositionId(music.id);
        const leader = await regularLogin({ name: "Month Leader", email: "mleader@example.com" });
        await linkLogin(leader.login, church);
        await nameMinistryLeader(refreshed, music.id, { personId: leader.login.personId });
        const leaderContext = await resolveChurchContext(leader.actor, { id: church.id });
        const player = await personWithoutLogin(church, { name: "Pat Player", email: "pat@example.com" });

        // Three ready Saturdays + one DST fallback Service awaiting time review in November 2028.
        const satDates = ["2028-11-04", "2028-11-11", "2028-11-18"];
        const readyServices = [];
        for (const [index, localDate] of satDates.entries()) {
            const service = await createService(refreshed, {
                name: `Saturday ${index + 1}`,
                localDate,
                startTime: "09:00",
                endTime: "10:30",
                endsNextDay: false,
                ministries: [{ ministryId: music.id, positions: [{ positionId: pos, coverageOverride: 2 }] }],
            });
            await addAssignment(
                leaderContext,
                { serviceId: service.id, ministryId: music.id },
                { personId: player.person.id, positionId: pos },
            );
            readyServices.push(service);
        }
        const pendingTimeService = await createService(refreshed, {
            name: "DST fallback",
            localDate: "2028-11-05",
            startTime: "01:30",
            endTime: "02:30",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        await addAssignment(
            leaderContext,
            { serviceId: pendingTimeService.id, ministryId: music.id },
            { personId: player.person.id, positionId: pos },
        );

        return { church, context: refreshed, music, pos, leader, leaderContext, player, readyServices, pendingTimeService };
    }

    it("previews three ready Saturdays and one pending-time Service, publishes only the accepted selection and leaves newly eligible Drafts unpublished", async () => {
        const { context, leaderContext, music, readyServices, pendingTimeService } = await novemberMonthFixtures();

        const preview = await previewMonthlyPublication(leaderContext, { month: "2028-11", ministryId: music.id });
        expect(preview.ready.map(({ serviceId }) => serviceId)).toEqual(readyServices.map(({ id }) => id));
        expect(preview.blocked).toMatchObject([{ serviceId: pendingTimeService.id, blockers: ["serviceTimePending"] }]);

        // Resolve the pending-time Service AFTER the preview: it becomes eligible outside the accepted selection.
        await resolveServiceTime(context, pendingTimeService.id, { start: { kind: "offset", offset: "-05:00" } });

        const selection = preview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint }));
        const result = await publishMonthSchedules(leaderContext, { month: "2028-11", ministryId: music.id, selection });
        expect(result.published.map(({ serviceId }) => serviceId)).toEqual(readyServices.map(({ id }) => id));

        // The three accepted Saturdays are published; the newly eligible Service outside the accepted selection stays Draft.
        for (const service of readyServices) {
            expect((await getSchedule(leaderContext, { serviceId: service.id, ministryId: music.id })).status).toBe("published");
        }
        expect((await getSchedule(leaderContext, { serviceId: pendingTimeService.id, ministryId: music.id })).status).toBe("draft");
    });

    it("rejects a stale preview on roster or Service change without publishing any Draft, then accepts fresh confirmation", async () => {
        const { church, context, leaderContext, music, pos, readyServices } = await novemberMonthFixtures();
        const extra = await personWithoutLogin(church, { name: "Extra Singer", email: "extra@example.com" });

        // 1. Roster change on one selected Draft invalidates the whole preview.
        const firstPreview = await previewMonthlyPublication(leaderContext, { month: "2028-11", ministryId: music.id });
        const secondKey = { serviceId: readyServices[1]!.id, ministryId: music.id };
        await addAssignment(leaderContext, secondKey, { personId: extra.person.id, positionId: pos });

        await expect(
            publishMonthSchedules(leaderContext, {
                month: "2028-11",
                ministryId: music.id,
                selection: firstPreview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
            }),
        ).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PREVIEW_STALE",
            details: { preview: { ready: expect.arrayContaining([expect.objectContaining({ serviceId: readyServices[1]!.id })]) } },
        });
        for (const service of readyServices) {
            expect((await getSchedule(leaderContext, { serviceId: service.id, ministryId: music.id })).status).toBe("draft");
        }

        // 2. Service cancellation after a fresh preview invalidates again and moves it into blocked.
        const secondPreview = await previewMonthlyPublication(leaderContext, { month: "2028-11", ministryId: music.id });
        await changeServiceStatus(context, readyServices[2]!.id, "cancel");

        await expect(
            publishMonthSchedules(leaderContext, {
                month: "2028-11",
                ministryId: music.id,
                selection: secondPreview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
            }),
        ).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PREVIEW_STALE",
            details: {
                preview: {
                    ready: [
                        expect.objectContaining({ serviceId: readyServices[0]!.id }),
                        expect.objectContaining({ serviceId: readyServices[1]!.id }),
                    ],
                    blocked: expect.arrayContaining([
                        expect.objectContaining({ serviceId: readyServices[2]!.id, blockers: ["serviceCancelled"] }),
                    ]),
                },
            },
        });
        for (const service of readyServices) {
            expect((await getSchedule(leaderContext, { serviceId: service.id, ministryId: music.id })).status).toBe("draft");
        }

        // 3. Fresh confirmation publishes the two remaining ready Saturdays.
        const freshPreview = await previewMonthlyPublication(leaderContext, { month: "2028-11", ministryId: music.id });
        const published = await publishMonthSchedules(leaderContext, {
            month: "2028-11",
            ministryId: music.id,
            selection: freshPreview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
        });
        expect(published.published.map(({ serviceId }) => serviceId)).toEqual([readyServices[0]!.id, readyServices[1]!.id]);
        expect((await getSchedule(leaderContext, { serviceId: readyServices[2]!.id, ministryId: music.id })).status).toBe("draft");
    });

    it("revalidates permissions at confirmation and handles sequential and concurrent retries idempotently", async () => {
        const { church, context, leader, leaderContext, music, readyServices } = await novemberMonthFixtures();
        const preview = await previewMonthlyPublication(leaderContext, { month: "2028-11", ministryId: music.id });
        const input = {
            month: "2028-11",
            ministryId: music.id,
            selection: preview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
        };

        // Revoking leadership before confirmation rejects with 403 and publishes nothing.
        await removeMinistryLeader(context, music.id, leader.login.personId);
        await expect(publishMonthSchedules(leaderContext, input)).rejects.toMatchObject({ status: 403 });
        expect((await getSchedule(context, { serviceId: readyServices[0]!.id, ministryId: music.id })).status).toBe("draft");

        // Restore leadership and confirm concurrently + sequentially.
        await nameMinistryLeader(context, music.id, { personId: leader.login.personId });
        const restoredLeader = await resolveChurchContext(leader.actor, { id: church.id });
        const [first, second] = await Promise.all([
            publishMonthSchedules(restoredLeader, input),
            publishMonthSchedules(restoredLeader, input),
        ]);
        const retried = await publishMonthSchedules(restoredLeader, input);

        expect(first.published.map(({ scheduleId }) => scheduleId)).toEqual(second.published.map(({ scheduleId }) => scheduleId));
        expect(retried.published.map(({ scheduleId }) => scheduleId)).toEqual(first.published.map(({ scheduleId }) => scheduleId));

        // Exactly 3 schedule.publish audit logs (1 per Schedule) and 1 consent request for Pat Player (deduplicated across the batch!).
        const logs = await db.auditLog.findMany({ where: { churchId: church.id, action: "schedule.publish" } });
        expect(logs).toHaveLength(3);
        const consentEmails = (await queuedEmails()).filter((job) => job.template === "consent-request");
        expect(consentEmails).toHaveLength(1);
    });
});

describe("Responding to upcoming Assignments", () => {
    afterEach(() => vi.useRealTimers());

    it("lists only the signed-in Person's upcoming published Assignments for the selected Church", async () => {
        const { church, context, music, welcome, positionId, service, key } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });

        const singer = await regularLogin({ name: "Clara Singer" });
        await linkLogin(singer.login, church);
        const peer = await regularLogin({ name: "Bruno Peer" });
        await linkLogin(peer.login, church);

        // Published Schedule for Watch night (2028-12-31 23:00 -> 2029-01-01 01:00 UTC)
        const withAssignments = await addAssignment(context, key, { personId: singer.login.personId, positionId });
        await addAssignment(context, key, { personId: peer.login.personId, positionId });
        await publishSchedule(context, key);

        // Draft Schedule in Welcome ministry (must never appear on Home)
        const draftKey = { serviceId: service.id, ministryId: welcome.id };
        await addAssignment(context, draftKey, { personId: singer.login.personId, positionId: implicitPositionId(welcome.id) });

        // Published Schedule in a second Church for the same Login (must be isolated by Church)
        const other = await administeredChurch();
        await updateChurch(other.context.actor, other.church.id, { requireConsent: false });
        await linkLogin(singer.login, other.church);
        const otherMinistry = await createMinistry(other.context, { name: "Sound", icon: "users", description: null });
        const otherPos = implicitPositionId(otherMinistry.id);
        const otherService = await createService(other.context, {
            name: "Other Sabbath",
            localDate: "2028-12-09",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: otherMinistry.id, positions: [{ positionId: otherPos }] }],
        });
        const otherKey = { serviceId: otherService.id, ministryId: otherMinistry.id };
        await addAssignment(other.context, otherKey, { personId: singer.login.personId, positionId: otherPos });
        await publishSchedule(other.context, otherKey);

        const singerContext = await resolveChurchContext(singer.actor, { id: church.id });
        const home = await listMyAssignments(singerContext, myAssignmentsQuery.parse({}));
        expect(home.pagination.total).toBe(1);
        expect(home.data).toEqual([
            expect.objectContaining({
                id: withAssignments.positions[0]!.assignments[0]!.id,
                scheduleId: withAssignments.id,
                positionId,
                positionName: null,
                status: "pending",
                respondedAt: null,
                needsResponse: true,
                canConfirm: true,
                canDecline: true,
                service: expect.objectContaining({ id: service.id, name: "Watch night", localDate: "2028-12-31" }),
                ministry: expect.objectContaining({ ministryId: music.id, name: "Music", icon: "users" }),
            }),
        ]);

        // Published Schedule exposes own response actions only on the viewer's own Assignment.
        const publishedView = await getSchedule(singerContext, key);
        const ownRow = publishedView.positions[0]!.assignments.find(({ person }) => person?.personId === singer.login.personId)!;
        const peerRow = publishedView.positions[0]!.assignments.find(({ person }) => person?.personId === peer.login.personId)!;
        expect(ownRow).toMatchObject({ isMine: true, canConfirm: true, canDecline: true });
        expect(peerRow).toMatchObject({ isMine: false, canConfirm: false, canDecline: false });

        // Instance administrator without a Link gets an empty Home list.
        const { actor: instanceActor } = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instanceActor, { id: church.id });
        expect((await listMyAssignments(instanceContext, myAssignmentsQuery.parse({}))).data).toEqual([]);
    });

    it("enforces ownership, Draft exclusion, Church isolation, status transitions, retries and immediate vacancy", async () => {
        const { church, context, music, welcome, positionId, service, key } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });

        const singer = await regularLogin({ name: "Clara Singer" });
        await linkLogin(singer.login, church);
        const peer = await regularLogin({ name: "Bruno Peer" });
        await linkLogin(peer.login, church);
        const leader = await regularLogin({ name: "Lia Leader" });
        await linkLogin(leader.login, church);
        await nameMinistryLeader(context, music.id, { personId: leader.login.personId });

        // Target is 3 on Music implicit position. Assign singer and peer -> 1 vacancy.
        const staffed = await addAssignment(context, key, { personId: singer.login.personId, positionId });
        const singerAssignmentId = staffed.positions[0]!.assignments[0]!.id;
        await addAssignment(context, key, { personId: peer.login.personId, positionId });

        // Draft Assignment cannot be responded to.
        const singerContext = await resolveChurchContext(singer.actor, { id: church.id });
        await expect(respondToAssignment(singerContext, key, singerAssignmentId, { response: "confirm" })).rejects.toMatchObject({
            status: 404,
            code: "SCHEDULE_ASSIGNMENT_NOT_FOUND",
        });

        await publishSchedule(context, key);

        // Another Person, another Church, or an unlinked Instance administrator cannot respond.
        const peerContext = await resolveChurchContext(peer.actor, { id: church.id });
        await expect(respondToAssignment(peerContext, key, singerAssignmentId, { response: "confirm" })).rejects.toMatchObject({
            status: 403,
        });
        const { context: otherChurch } = await administeredChurch();
        await expect(respondToAssignment(otherChurch, key, singerAssignmentId, { response: "confirm" })).rejects.toMatchObject({
            status: 404,
            code: "SCHEDULE_ASSIGNMENT_NOT_FOUND",
        });
        const { actor: instanceActor } = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instanceActor, { id: church.id });
        await expect(respondToAssignment(instanceContext, key, singerAssignmentId, { response: "confirm" })).rejects.toMatchObject({
            status: 403,
        });

        // Confirm from pending -> confirmed, and retry is idempotent.
        const confirmed = await respondToAssignment(singerContext, key, singerAssignmentId, { response: "confirm" });
        const confirmedRow = confirmed.positions[0]!.assignments.find(({ id }) => id === singerAssignmentId)!;
        expect(confirmedRow).toMatchObject({ status: "confirmed", isMine: true, canConfirm: false, canDecline: true });
        expect(confirmedRow.respondedAt).toBeInstanceOf(Date);
        expect(confirmed.positions[0]!.vacancies).toBe(1);

        const confirmRetry = await respondToAssignment(singerContext, key, singerAssignmentId, { response: "confirm" });
        expect(confirmRetry.positions[0]!.assignments.find(({ id }) => id === singerAssignmentId)!.respondedAt).toEqual(
            confirmedRow.respondedAt,
        );
        expect(await db.auditLog.count({ where: { churchId: church.id, action: "assignment.confirm" } })).toBe(1);

        // Decline from confirmed -> declined, frees place immediately (vacancies: 1 -> 2), cannot confirm again, decline retry is idempotent.
        const declined = await respondToAssignment(singerContext, key, singerAssignmentId, { response: "decline" });
        const declinedRow = declined.positions[0]!.assignments.find(({ id }) => id === singerAssignmentId)!;
        expect(declinedRow).toMatchObject({ status: "declined", isMine: true, canConfirm: false, canDecline: false });
        expect(declined.positions[0]!.vacancies).toBe(2);

        const declineRetry = await respondToAssignment(singerContext, key, singerAssignmentId, { response: "decline" });
        expect(declineRetry.positions[0]!.assignments.find(({ id }) => id === singerAssignmentId)!.respondedAt).toEqual(
            declinedRow.respondedAt,
        );
        await expect(respondToAssignment(singerContext, key, singerAssignmentId, { response: "confirm" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_ASSIGNMENT_DECLINED",
        });

        // Decline audit records Ministry leaders with no personal values.
        const declineLogs = await db.auditLog.findMany({ where: { churchId: church.id, action: "assignment.decline" } });
        expect(declineLogs).toHaveLength(1);
        expect(declineLogs[0]!.metadata).toMatchObject({
            serviceId: service.id,
            ministryId: music.id,
            scheduleId: declined.id,
            positionId,
            personId: singer.login.personId,
            previousStatus: "confirmed",
            recipientRole: "ministryLeaders",
            recipientPersonIds: [leader.login.personId],
        });
        expect(JSON.stringify(declineLogs[0]!.metadata)).not.toContain("Clara");

        // Fallback to Church administrators when the Ministry has no leaders.
        const welcomeKey = { serviceId: service.id, ministryId: welcome.id };
        const welcomePos = implicitPositionId(welcome.id);
        const welcomeDraft = await addAssignment(context, welcomeKey, { personId: singer.login.personId, positionId: welcomePos });
        const welcomeAssignmentId = welcomeDraft.positions[0]!.assignments[0]!.id;
        await publishSchedule(context, welcomeKey);
        await respondToAssignment(singerContext, welcomeKey, welcomeAssignmentId, { response: "decline" });

        const fallbackLog = await db.auditLog.findFirstOrThrow({
            where: { churchId: church.id, action: "assignment.decline", entityId: welcomeAssignmentId },
        });
        expect(fallbackLog.metadata).toMatchObject({
            recipientRole: "churchAdministrators",
            recipientPersonIds: [context.link!.personId],
        });
    });

    it("allows responses after Service start and rejects at the overnight Service end cutoff, or when cancelled or time-pending", async () => {
        const { church, context, positionId, service, key } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });

        const singer = await regularLogin({ name: "Overnight Singer" });
        await linkLogin(singer.login, church);
        const draft = await addAssignment(context, key, { personId: singer.login.personId, positionId });
        const assignmentId = draft.positions[0]!.assignments[0]!.id;
        await publishSchedule(context, key);

        const singerContext = await resolveChurchContext(singer.actor, { id: church.id });
        // Watch night in America/Sao_Paulo (-03:00): starts 2029-01-01T02:00:00.000Z, ends 2029-01-01T04:00:00.000Z.
        vi.useFakeTimers({ toFake: ["Date"] });

        // 1ms before end (after start, next local calendar day): still visible on Home and still accepts response.
        vi.setSystemTime(new Date("2029-01-01T03:59:59.999Z"));
        const inProgressHome = await listMyAssignments(singerContext, myAssignmentsQuery.parse({}));
        expect(inProgressHome.data).toHaveLength(1);
        expect(inProgressHome.data[0]).toMatchObject({
            id: assignmentId,
            canConfirm: true,
            canDecline: true,
            service: expect.objectContaining({ hasStarted: true }),
        });
        await respondToAssignment(singerContext, key, assignmentId, { response: "confirm" });

        // Exact end instant: no longer upcoming on Home, and response is rejected.
        vi.setSystemTime(new Date("2029-01-01T04:00:00.000Z"));
        expect((await listMyAssignments(singerContext, myAssignmentsQuery.parse({}))).data).toEqual([]);
        await expect(respondToAssignment(singerContext, key, assignmentId, { response: "decline" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_ENDED",
        });

        // Cancelled Service rejects responses and hides response actions on Home and Schedule.
        vi.setSystemTime(new Date("2028-12-20T12:00:00.000Z"));
        await changeServiceStatus(context, service.id, "cancel");
        const cancelledHome = await listMyAssignments(singerContext, myAssignmentsQuery.parse({}));
        expect(cancelledHome.data[0]).toMatchObject({ id: assignmentId, canConfirm: false, canDecline: false, needsResponse: false });
        await expect(respondToAssignment(singerContext, key, assignmentId, { response: "decline" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_CANCELLED",
        });

        // Unresolved (pending) Service hours after a time zone rules update also suspend responses.
        await changeServiceStatus(context, service.id, "reopen");
        await publishSchedule(context, key);
        await reconcileChurchServiceTimeZoneRules(church.id, {
            version: "9999z",
            resolve: (date, time) => ({ date, time, instant: null, offsets: ["-03:00", "-02:00"] }),
        });
        await expect(respondToAssignment(singerContext, key, assignmentId, { response: "decline" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_TIME_PENDING",
        });
    });

    it("lets a Person awaiting consent see and respond to their own Assignment while keeping their name masked to others", async () => {
        const { church, context, positionId, key } = await fixtures();
        await updateChurch(context.actor, church.id, {
            dataProtectionContact: { name: "Privacy Office", email: "privacy@example.com", phone: null },
        });
        await publishNotice(context, {});

        const pendingPerson = await regularLogin({ name: "Pending Consent" });
        await linkLogin(pendingPerson.login, church);
        const viewer = await regularLogin({ name: "General Viewer" });
        await linkLogin(viewer.login, church);

        const draft = await addAssignment(context, key, { personId: pendingPerson.login.personId, positionId });
        const assignmentId = draft.positions[0]!.assignments[0]!.id;
        await publishSchedule(context, key);

        const pendingContext = await resolveChurchContext(pendingPerson.actor, { id: church.id });
        const viewerContext = await resolveChurchContext(viewer.actor, { id: church.id });

        // General viewer sees masked name and no response buttons.
        const generalView = await getSchedule(viewerContext, key);
        expect(generalView.positions[0]!.assignments[0]).toMatchObject({
            id: assignmentId,
            person: null,
            awaitingConsent: true,
            isMine: false,
            canConfirm: false,
            canDecline: false,
        });

        // The Person themselves sees their Assignment on Home and can confirm while consent is still pending.
        const home = await listMyAssignments(pendingContext, myAssignmentsQuery.parse({}));
        expect(home.data).toHaveLength(1);
        expect(home.data[0]).toMatchObject({ id: assignmentId, status: "pending", canConfirm: true, canDecline: true });
        const confirmed = await respondToAssignment(pendingContext, key, assignmentId, { response: "confirm" });
        expect(confirmed.positions[0]!.assignments[0]).toMatchObject({
            id: assignmentId,
            status: "confirmed",
            awaitingConsent: true,
            person: expect.objectContaining({ name: "Pending Consent" }),
        });
    });
});

describe("Confirmation deadlines", () => {
    afterEach(() => vi.useRealTimers());

    it("restricts the confirmation deadline setting to Church administrators and preserves existing announced deadlines on changes", async () => {
        const { church, context, music, positionId } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });

        const leader = await regularLogin({ name: "Lia Leader" });
        await linkLogin(leader.login, church);
        await nameMinistryLeader(context, music.id, { personId: leader.login.personId });
        const member = await regularLogin({ name: "Marta Member" });
        await linkLogin(member.login, church);
        const { actor: instanceActor } = await instanceAdministrator();
        const { actor: strangerActor } = await regularLogin({ name: "Stranger" });

        // Non-admins are refused; stranger gets 404.
        await expect(updateChurch(leader.actor, church.id, { confirmationDeadlineDays: 2 })).rejects.toMatchObject({ status: 403 });
        await expect(updateChurch(member.actor, church.id, { confirmationDeadlineDays: 2 })).rejects.toMatchObject({ status: 403 });
        await expect(updateChurch(instanceActor, church.id, { confirmationDeadlineDays: 2 })).rejects.toMatchObject({ status: 403 });
        await expect(updateChurch(strangerActor, church.id, { confirmationDeadlineDays: 2 })).rejects.toMatchObject({ status: 404 });

        // Church administrator enables a 2-day deadline.
        const enabled = await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 2 });
        expect(enabled.confirmationDeadlineDays).toBe(2);

        const sabbath1 = await createService(context, {
            name: "First Sabbath",
            localDate: "2028-11-04",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
        });
        const sabbath2 = await createService(context, {
            name: "Second Sabbath",
            localDate: "2028-11-11",
            startTime: "19:30",
            endTime: "21:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
        });
        const sabbath3 = await createService(context, {
            name: "Third Sabbath",
            localDate: "2028-11-18",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
        });

        const key1 = { serviceId: sabbath1.id, ministryId: music.id };
        const key2 = { serviceId: sabbath2.id, ministryId: music.id };
        const key3 = { serviceId: sabbath3.id, ministryId: music.id };
        await addAssignment(context, key1, { personId: member.login.personId, positionId });
        await addAssignment(context, key2, { personId: member.login.personId, positionId });
        await addAssignment(context, key3, { personId: member.login.personId, positionId });

        // Publish first Sabbath individually with 2-day deadline -> announced Thursday 2028-11-02.
        const pub1 = await publishSchedule(context, key1);
        expect(pub1.confirmationDeadline).toBe("2028-11-02");

        // Change Church setting to 4 days -> first Sabbath keeps 2028-11-02; monthly publication of second uses 4 days (2028-11-07).
        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 4 });
        const preview = await previewMonthlyPublication(context, { month: "2028-11", ministryId: music.id });
        const ready2 = preview.ready.find(({ serviceId }) => serviceId === sabbath2.id)!;
        expect(ready2.confirmationDeadline).toBe("2028-11-07");

        const monthPub = await publishMonthSchedules(context, {
            month: "2028-11",
            ministryId: music.id,
            selection: [{ scheduleId: ready2.scheduleId, fingerprint: ready2.fingerprint }],
        });
        expect(monthPub.published[0]!.confirmationDeadline).toBe("2028-11-07");
        expect((await getSchedule(context, key1)).confirmationDeadline).toBe("2028-11-02");
        expect((await getSchedule(context, key2)).confirmationDeadline).toBe("2028-11-07");

        // Disable the setting -> previously announced deadlines stay intact; third Sabbath publishes with null deadline.
        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: null });
        const pub3 = await publishSchedule(context, key3);
        expect(pub3.confirmationDeadline).toBeNull();
        expect((await getSchedule(context, key1)).confirmationDeadline).toBe("2028-11-02");
        expect((await getSchedule(context, key2)).confirmationDeadline).toBe("2028-11-07");
    });

    it("marks Pending Assignments overdue at local midnight independent of start hour, handles DST and overnight Services, and accepts late responses", async () => {
        const { church, context, music, positionId, service: overnightService, key: overnightKey } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });

        const member = await regularLogin({ name: "Late Responder" });
        await linkLogin(member.login, church);
        const peer = await regularLogin({ name: "General Viewer" });
        await linkLogin(peer.login, church);

        // Saturday 2028-11-04 evening service in America/Sao_Paulo (-03:00), 2-day deadline -> 2028-11-02 (Thu).
        // Overdue boundary: midnight Thu->Fri in America/Sao_Paulo = 2028-11-03T03:00:00.000Z.
        const saturdayEvening = await createService(context, {
            name: "Saturday Vesper",
            localDate: "2028-11-04",
            startTime: "18:30",
            endTime: "20:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
        });
        const satKey = { serviceId: saturdayEvening.id, ministryId: music.id };
        const satDraft = await addAssignment(context, satKey, { personId: member.login.personId, positionId });
        const satAssignmentId = satDraft.positions[0]!.assignments[0]!.id;
        await publishSchedule(context, satKey);

        // Overnight Watch night (2028-12-31 23:00 -> 2029-01-01 01:00 America/Sao_Paulo), 2-day deadline -> 2028-12-29.
        await addAssignment(context, overnightKey, { personId: member.login.personId, positionId });
        const overnightPub = await publishSchedule(context, overnightKey);
        expect(overnightPub.confirmationDeadline).toBe("2028-12-29");
        expect(overnightService.endsNextDay).toBe(true);

        // DST transition in America/New_York: fall-back Sunday 2028-11-05 (25-hour day, ends in EST -05:00).
        // Tuesday 2028-11-07 Service with 2-day deadline -> Sunday 2028-11-05.
        // Overdue boundary: Monday 2028-11-06 00:00 EST = 2028-11-06T05:00:00.000Z.
        const ny = await administeredChurch({ timeZone: "America/New_York" });
        await updateChurch(ny.context.actor, ny.church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
        const nyMusic = await createMinistry(ny.context, { name: "Music", icon: "users", description: null });
        const nyPos = implicitPositionId(nyMusic.id);
        await linkLogin(member.login, ny.church);
        const dstService = await createService(ny.context, {
            name: "Midweek Prayer",
            localDate: "2028-11-07",
            startTime: "19:00",
            endTime: "20:30",
            endsNextDay: false,
            ministries: [{ ministryId: nyMusic.id, positions: [{ positionId: nyPos }] }],
        });
        const dstKey = { serviceId: dstService.id, ministryId: nyMusic.id };
        await addAssignment(ny.context, dstKey, { personId: member.login.personId, positionId: nyPos });
        const dstPub = await publishSchedule(ny.context, dstKey);
        expect(dstPub.confirmationDeadline).toBe("2028-11-05");

        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        const peerContext = await resolveChurchContext(peer.actor, { id: church.id });

        vi.useFakeTimers({ toFake: ["Date"] });

        // 1ms before local midnight (Thu 23:59:59.999 BRT): NOT overdue yet.
        vi.setSystemTime(new Date("2028-11-03T02:59:59.999Z"));
        expect((await getSchedule(context, satKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: false,
        });

        // At exact local midnight (Fri 00:00:00.000 BRT): overdue for manager, status preserved as pending, hidden from peer!
        vi.setSystemTime(new Date("2028-11-03T03:00:00.000Z"));
        expect((await getSchedule(context, satKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: true,
        });
        expect((await getSchedule(peerContext, satKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: false,
        });
        const home = await listMyAssignments(memberContext, myAssignmentsQuery.parse({ pageSize: 1, page: 1 }));
        expect(home.pagination.total).toBe(2);
        expect(home.pendingCount).toBe(2);
        const satHome = home.data.find(({ id }) => id === satAssignmentId)!;
        expect(satHome).toMatchObject({
            confirmationDeadline: "2028-11-02",
            status: "pending",
            needsResponse: true,
            canConfirm: true,
            canDecline: true,
        });
        expect(satHome).not.toHaveProperty("overdue");

        // Cancelling clears overdue even for managers while preserving pending status; reopening recovers it as a Draft until republished.
        await changeServiceStatus(context, saturdayEvening.id, "cancel");
        expect((await getSchedule(context, satKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: false,
        });
        await changeServiceStatus(context, saturdayEvening.id, "reopen");
        expect(await getSchedule(context, satKey)).toMatchObject({
            status: "draft",
            positions: [{ assignments: [{ status: "pending", overdue: false }] }],
        });
        const republished = await publishSchedule(context, satKey);
        expect((await getSchedule(context, satKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: true,
        });

        // Late confirmation is accepted after the deadline and clears overdue!
        const confirmed = await respondToAssignment(memberContext, satKey, satAssignmentId, {
            response: "confirm",
            publishedAt: republished.publishedAt!.toISOString(),
        });
        expect(confirmed.positions[0]!.assignments[0]).toMatchObject({ status: "confirmed", overdue: false });

        // DST fall-back boundary check in America/New_York: 1ms before Mon 00:00 EST vs exact Mon 00:00 EST.
        vi.setSystemTime(new Date("2028-11-06T04:59:59.999Z"));
        expect((await getSchedule(ny.context, dstKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: false,
        });
        vi.setSystemTime(new Date("2028-11-06T05:00:00.000Z"));
        expect((await getSchedule(ny.context, dstKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: true,
        });

        // Overnight Service deadline boundary: Dec 29 23:59:59.999 BRT vs Dec 30 00:00:00.000 BRT.
        vi.setSystemTime(new Date("2028-12-30T02:59:59.999Z"));
        expect((await getSchedule(context, overnightKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: false,
        });
        vi.setSystemTime(new Date("2028-12-30T03:00:00.000Z"));
        expect((await getSchedule(context, overnightKey)).positions[0]!.assignments[0]).toMatchObject({
            status: "pending",
            overdue: true,
        });
    });
});

describe("Editing and removing published Schedules", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("edits Assignments on a published Schedule, preserves responses on move, requests consent and audits only affected people", async () => {
        const { church, context, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, {
            dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
        });
        const notice = await publishNotice(context, {});

        const alice = await regularLogin({ name: "Alice Keys", email: "alice-pub@example.com" });
        const bob = await regularLogin({ name: "Bob Vocals", email: "bob-pub@example.com" });
        const member = await regularLogin({ name: "Ordinary Viewer", email: "viewer-pub@example.com" });
        await linkLogin(alice.login, church);
        await linkLogin(bob.login, church);
        await linkLogin(member.login, church);
        await giveOwnConsent(alice.actor, church.id, { version: notice.number, language: "pt-BR" });
        await giveOwnConsent(bob.actor, church.id, { version: notice.number, language: "pt-BR" });
        const carol = await personWithoutLogin(church, { name: "Carol Awaiting", email: "carol-pub@example.com" });

        await addAssignment(context, key, { personId: alice.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: bob.login.personId, positionId: vocals.id });
        const published = await publishSchedule(context, key);
        expect(published).toMatchObject({
            status: "published",
            canEdit: true,
            canRemove: true,
            canDiscard: false,
        });

        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });
        const bobContext = await resolveChurchContext(bob.actor, { id: church.id });
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        const instanceAdmin = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instanceAdmin.actor, { id: church.id });

        // Non-managers cannot edit or remove published Schedules.
        for (const viewer of [memberContext, instanceContext]) {
            expect(await getSchedule(viewer, key)).toMatchObject({ canEdit: false, canRemove: false });
            await expect(addAssignment(viewer, key, { personId: carol.person.id, positionId: keyboard.id })).rejects.toMatchObject({
                status: 403,
            });
            await expect(removeSchedule(viewer, key)).rejects.toMatchObject({ status: 403 });
        }

        // Coverage overrides remain Draft-only once published.
        await expect(saveCoverage(context, key, { positionId: keyboard.id, targetOverride: 4 })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_ALREADY_PUBLISHED",
        });

        const aliceAssignmentId = published.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]!.id;
        const bobAssignmentId = published.positions.find(({ positionId }) => positionId === vocals.id)!.assignments[0]!.id;

        const afterAliceConfirm = await respondToAssignment(aliceContext, key, aliceAssignmentId, { response: "confirm" });
        const aliceRespondedAt = afterAliceConfirm.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]!
            .respondedAt;
        expect(aliceRespondedAt).toBeInstanceOf(Date);

        // Adding a new person to a published Schedule makes them Pending and requests consent if awaiting.
        const addedCarol = await addAssignment(context, key, { personId: carol.person.id, positionId: keyboard.id });
        const carolAssignment = addedCarol.positions
            .find(({ positionId }) => positionId === keyboard.id)!
            .assignments.find(({ person }) => person?.personId === carol.person.id)!;
        expect(carolAssignment).toMatchObject({ status: "pending", awaitingConsent: true });
        expect(await queuedEmails()).toEqual(
            expect.arrayContaining([expect.objectContaining({ template: "consent-request", to: "carol-pub@example.com" })]),
        );

        // Repeating the same add is idempotent and writes no second audit entry.
        const repeatedAdd = await addAssignment(context, key, { personId: carol.person.id, positionId: keyboard.id });
        expect(repeatedAdd.updatedAt).toEqual(addedCarol.updatedAt);
        const carolAddAudits = await db.auditLog.findMany({
            where: { churchId: church.id, action: "assignment.add", entityId: carolAssignment.id },
        });
        expect(carolAddAudits).toHaveLength(1);
        expect(carolAddAudits[0]!.metadata).toEqual({
            serviceId: key.serviceId,
            ministryId: key.ministryId,
            scheduleId: published.id,
            positionId: keyboard.id,
            personId: carol.person.id,
            status: "pending",
            published: true,
            awaitingConsent: true,
        });

        // Moving Alice (Confirmed) from Keyboard to Vocals preserves Confirmed & respondedAt and leaves Bob & Carol unchanged.
        const movedAlice = await moveAssignment(context, key, aliceAssignmentId, { positionId: vocals.id }, addedCarol.updatedAt);
        const vocalsAfter = movedAlice.positions.find(({ positionId }) => positionId === vocals.id)!;
        const keyboardAfter = movedAlice.positions.find(({ positionId }) => positionId === keyboard.id)!;
        expect(vocalsAfter.assignments.find(({ id }) => id === aliceAssignmentId)).toMatchObject({
            status: "confirmed",
            respondedAt: aliceRespondedAt,
        });
        expect(vocalsAfter.assignments.find(({ id }) => id === bobAssignmentId)).toMatchObject({ status: "pending", respondedAt: null });
        expect(keyboardAfter.assignments.find(({ id }) => id === carolAssignment.id)).toMatchObject({
            status: "pending",
            respondedAt: null,
        });
        expect(vocalsAfter).toMatchObject({ target: 1, vacancies: 0, excess: 1 });
        expect(keyboardAfter).toMatchObject({ target: 2, vacancies: 1, excess: 0 });

        // Repeating the same move is idempotent; audit records ONLY Alice's Position change without personal values.
        const repeatedMove = await moveAssignment(context, key, aliceAssignmentId, { positionId: vocals.id });
        expect(repeatedMove.updatedAt).toEqual(movedAlice.updatedAt);
        const moveAudits = await db.auditLog.findMany({
            where: { churchId: church.id, action: "assignment.move", entityId: aliceAssignmentId },
        });
        expect(moveAudits).toHaveLength(1);
        expect(moveAudits[0]!.metadata).toEqual({
            serviceId: key.serviceId,
            ministryId: key.ministryId,
            scheduleId: published.id,
            fromPositionId: keyboard.id,
            positionId: vocals.id,
            personId: alice.login.personId,
            status: "confirmed",
            published: true,
            awaitingConsent: false,
        });

        // Moving a Pending person (Carol) preserves Pending too.
        const movedCarol = await moveAssignment(context, key, carolAssignment.id, { positionId: vocals.id });
        expect(
            movedCarol.positions
                .find(({ positionId }) => positionId === vocals.id)!
                .assignments.find(({ id }) => id === carolAssignment.id),
        ).toMatchObject({ status: "pending", awaitingConsent: true });

        // Bob declines Vocals: manager cannot move or remove a Declined Assignment, and can re-assign Bob as a new Pending Assignment.
        await respondToAssignment(bobContext, key, bobAssignmentId, { response: "decline" });
        await expect(moveAssignment(context, key, bobAssignmentId, { positionId: keyboard.id })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_ASSIGNMENT_DECLINED",
        });
        await expect(removeAssignment(context, key, bobAssignmentId)).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_ASSIGNMENT_DECLINED",
        });
        const reassignedBob = await addAssignment(context, key, { personId: bob.login.personId, positionId: vocals.id });
        const bobAssignments = reassignedBob.positions
            .find(({ positionId }) => positionId === vocals.id)!
            .assignments.filter(({ person }) => person?.personId === bob.login.personId);
        expect(bobAssignments.map(({ status }) => status)).toEqual(["pending", "declined"]);

        // Removing Carol records only Carol's removal metadata.
        await removeAssignment(context, key, carolAssignment.id);
        const removeAudits = await db.auditLog.findMany({
            where: { churchId: church.id, action: "assignment.remove", entityId: carolAssignment.id },
        });
        expect(removeAudits).toHaveLength(1);
        expect(removeAudits[0]!.metadata).toEqual({
            serviceId: key.serviceId,
            ministryId: key.ministryId,
            scheduleId: published.id,
            positionId: vocals.id,
            personId: carol.person.id,
            previousStatus: "pending",
            published: true,
            awaitingConsent: true,
        });
    });

    it("keeps a published Schedule visible with vacancies at zero active Assignments, allows refilling or removal and unlocks Service changes", async () => {
        const { church, context, service, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });

        const alice = await regularLogin({ name: "Alice Last" });
        const bob = await regularLogin({ name: "Bob Decliner" });
        const member = await regularLogin({ name: "Viewer Member" });
        await linkLogin(alice.login, church);
        await linkLogin(bob.login, church);
        await linkLogin(member.login, church);
        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });
        const bobContext = await resolveChurchContext(bob.actor, { id: church.id });
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });

        await addAssignment(context, key, { personId: alice.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: bob.login.personId, positionId: vocals.id });
        const published = await publishSchedule(context, key);
        const aliceAssignmentId = published.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]!.id;
        const bobAssignmentId = published.positions.find(({ positionId }) => positionId === vocals.id)!.assignments[0]!.id;

        await respondToAssignment(bobContext, key, bobAssignmentId, { response: "decline" });
        const emptied = await removeAssignment(context, key, aliceAssignmentId);

        // Published Schedule stays visible with full vacancies at zero active Assignments.
        expect(emptied).toMatchObject({
            id: published.id,
            status: "published",
            canEdit: true,
            canRemove: true,
            positions: [
                { positionId: keyboard.id, target: 2, vacancies: 2, excess: 0, assignments: [] },
                { positionId: vocals.id, target: 1, vacancies: 1, excess: 0, assignments: [{ id: bobAssignmentId, status: "declined" }] },
            ],
        });
        expect(await getSchedule(memberContext, key)).toMatchObject({ id: published.id, status: "published" });

        // Manager can refill an emptied published Schedule.
        const refilled = await addAssignment(context, key, { personId: alice.login.personId, positionId: keyboard.id });
        const aliceRefillId = refilled.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]!.id;
        expect((await listMyAssignments(aliceContext, myAssignmentsQuery.parse({}))).data).toHaveLength(1);

        // discardDraft rejects published Schedules; Ministry removal and Service deletion remain blocked until removal.
        await expect(discardDraft(context, key)).rejects.toMatchObject({ status: 409, code: "SCHEDULE_ALREADY_PUBLISHED" });
        await expect(updateService(context, service.id, { ministries: [] })).rejects.toMatchObject({
            status: 409,
            code: "SERVICE_MINISTRY_HAS_PUBLISHED_SCHEDULE",
        });
        await expect(deleteService(context, service.id)).rejects.toMatchObject({
            status: 409,
            code: "SERVICE_HAS_PUBLISHED_SCHEDULE",
        });

        // Stale expectedUpdatedAt is rejected with 412; explicit removal hides the Schedule and preserves notification metadata.
        await expect(removeSchedule(context, key, emptied.updatedAt)).rejects.toMatchObject({ status: 412 });
        await removeSchedule(context, key, refilled.updatedAt);

        expect(await getSchedule(context, key)).toMatchObject({ id: null, status: "absent", canRemove: false });
        await expect(getSchedule(memberContext, key)).rejects.toMatchObject({ status: 403 });
        expect((await listSchedules(memberContext, month("2028-12"))).data).toEqual([]);
        expect((await listMyAssignments(aliceContext, myAssignmentsQuery.parse({}))).data).toEqual([]);

        const removeLogs = await db.auditLog.findMany({
            where: { churchId: church.id, action: "schedule.remove", entityId: published.id },
        });
        expect(removeLogs).toHaveLength(1);
        expect(removeLogs[0]!.metadata).toEqual({
            serviceId: key.serviceId,
            ministryId: key.ministryId,
            publishedAt: published.publishedAt!.toISOString(),
            assignmentIds: [aliceRefillId],
            personIds: [alice.login.personId],
            awaitingConsentPersonIds: [],
        });

        // Repeat removal is idempotent with no duplicate audit entry.
        await removeSchedule(context, key);
        expect(await db.auditLog.count({ where: { churchId: church.id, action: "schedule.remove" } })).toBe(1);

        // Removing the Ministry from the Service and deleting the Service are now allowed.
        const unlinked = await updateService(context, service.id, { ministries: [] });
        expect(unlinked.ministries).toEqual([]);
        await deleteService(context, service.id);
    });

    it("serializes edit and response races and blocks manager edits and removals once the Service starts", async () => {
        const { church, context, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });

        const alice = await regularLogin({ name: "Alice Racer" });
        const bob = await regularLogin({ name: "Bob Racer" });
        const carol = await regularLogin({ name: "Carol Racer" });
        await linkLogin(alice.login, church);
        await linkLogin(bob.login, church);
        await linkLogin(carol.login, church);
        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });
        const bobContext = await resolveChurchContext(bob.actor, { id: church.id });
        const carolContext = await resolveChurchContext(carol.actor, { id: church.id });

        await addAssignment(context, key, { personId: alice.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: bob.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: carol.login.personId, positionId: vocals.id });
        const published = await publishSchedule(context, key);

        const aliceId = published.positions
            .find(({ positionId }) => positionId === keyboard.id)!
            .assignments.find(({ person }) => person?.personId === alice.login.personId)!.id;
        const bobId = published.positions
            .find(({ positionId }) => positionId === keyboard.id)!
            .assignments.find(({ person }) => person?.personId === bob.login.personId)!.id;
        const carolId = published.positions.find(({ positionId }) => positionId === vocals.id)!.assignments[0]!.id;

        // Race 1: move + confirm on Alice -> always ends Confirmed in Vocals with both audits recorded.
        await Promise.all([
            moveAssignment(context, key, aliceId, { positionId: vocals.id }),
            respondToAssignment(aliceContext, key, aliceId, { response: "confirm" }),
        ]);
        const afterRace1 = await getSchedule(context, key);
        expect(
            afterRace1.positions.find(({ positionId }) => positionId === vocals.id)!.assignments.find(({ id }) => id === aliceId),
        ).toMatchObject({ status: "confirmed" });

        // Race 2: move + decline on Bob -> either decline won (move rejected 409) or move won then decline ran; never active.
        const [moveOutcome, declineOutcome] = await Promise.allSettled([
            moveAssignment(context, key, bobId, { positionId: vocals.id }),
            respondToAssignment(bobContext, key, bobId, { response: "decline" }),
        ]);
        expect(declineOutcome.status).toBe("fulfilled");
        const moveOutcomeTag =
            moveOutcome.status === "rejected" ? `${moveOutcome.reason?.status}:${moveOutcome.reason?.code}` : "fulfilled";
        expect(["fulfilled", "409:SCHEDULE_ASSIGNMENT_DECLINED"]).toContain(moveOutcomeTag);
        const afterRace2 = await getSchedule(context, key);
        const bobAfterRace2 = afterRace2.positions.flatMap(({ assignments }) => assignments).find(({ id }) => id === bobId)!;
        expect(bobAfterRace2.status).toBe("declined");

        // Race 3: remove + confirm on Carol -> Carol is removed; if remove won first, confirm returned 404.
        const [removeOutcome, confirmOutcome] = await Promise.allSettled([
            removeAssignment(context, key, carolId),
            respondToAssignment(carolContext, key, carolId, { response: "confirm" }),
        ]);
        expect(removeOutcome.status).toBe("fulfilled");
        const confirmOutcomeTag =
            confirmOutcome.status === "rejected" ? `${confirmOutcome.reason?.status}:${confirmOutcome.reason?.code}` : "fulfilled";
        expect(["fulfilled", "404:SCHEDULE_ASSIGNMENT_NOT_FOUND"]).toContain(confirmOutcomeTag);
        const afterRace3 = await getSchedule(context, key);
        expect(afterRace3.positions.flatMap(({ assignments }) => assignments).find(({ id }) => id === carolId)).toBeUndefined();

        // Once the Service starts (2028-12-31 23:00 America/Sao_Paulo = 2029-01-01T02:00:00Z), manager edits & removal are blocked.
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2029-01-01T02:00:00.000Z"));
        const startedView = await getSchedule(context, key);
        expect(startedView).toMatchObject({ canEdit: false, canRemove: false, service: { hasStarted: true } });
        await expect(addAssignment(context, key, { personId: carol.login.personId, positionId: keyboard.id })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_UNAVAILABLE",
        });
        await expect(moveAssignment(context, key, aliceId, { positionId: keyboard.id })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_UNAVAILABLE",
        });
        await expect(removeAssignment(context, key, aliceId)).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_UNAVAILABLE",
        });
        await expect(removeSchedule(context, key)).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_UNAVAILABLE",
        });
        // Person can still respond until the Service ends!
        await expect(respondToAssignment(aliceContext, key, aliceId, { response: "decline" })).resolves.toMatchObject({
            status: "published",
        });

        // A cancelled future Service blocks published edits while still allowing explicit Schedule removal.
        vi.useRealTimers();
        const cancelledService = await createService(context, {
            name: "Cancelled worship",
            localDate: "2028-12-20",
            startTime: "19:00",
            endTime: "20:00",
            endsNextDay: false,
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        const cancelledKey = { serviceId: cancelledService.id, ministryId: key.ministryId };
        await addAssignment(context, cancelledKey, { personId: alice.login.personId, positionId: keyboard.id });
        const cancelledPub = await publishSchedule(context, cancelledKey);
        const cancelledAliceId = cancelledPub.positions[0]!.assignments[0]!.id;
        await changeServiceStatus(context, cancelledService.id, "cancel");
        expect(await getSchedule(context, cancelledKey)).toMatchObject({
            status: "published",
            canEdit: false,
            canRemove: true,
        });
        await expect(addAssignment(context, cancelledKey, { personId: bob.login.personId, positionId: keyboard.id })).rejects.toMatchObject(
            { status: 409, code: "SCHEDULE_SERVICE_UNAVAILABLE" },
        );
        await expect(removeAssignment(context, cancelledKey, cancelledAliceId)).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_UNAVAILABLE",
        });
        await removeSchedule(context, cancelledKey);
        expect(await getSchedule(context, cancelledKey)).toMatchObject({ id: null, status: "absent" });
    });
});

it("emits committed published Schedule changes once and leaves Draft edits out of webhooks", async () => {
    const { church, context, service, key, keyboard, vocals } = await scheduleFixtures();
    const webhook = await createWebhookEndpoint(context, {
        url: "https://example.test/schedules",
        description: null,
        events: ["schedule.published", "schedule.removed", "assignment.added", "assignment.moved", "assignment.removed"],
    });
    const first = await personWithoutLogin(church);
    const second = await personWithoutLogin(church);
    const deliveries = () => listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}));
    await addAssignment(context, key, { personId: first.person.id, positionId: keyboard.id });
    expect((await deliveries()).data).toEqual([]);
    await publishSchedule(context, key);
    const added = await addAssignment(context, key, { personId: second.person.id, positionId: keyboard.id });
    await addAssignment(context, key, { personId: second.person.id, positionId: keyboard.id });
    const assignmentId = added.positions[0]!.assignments.find(({ person }) => person?.personId === second.person.id)!.id;
    await moveAssignment(context, key, assignmentId, { positionId: vocals.id });
    await moveAssignment(context, key, assignmentId, { positionId: vocals.id });
    await removeAssignment(context, key, assignmentId);
    await changeServiceStatus(context, service.id, "cancel");
    await changeServiceStatus(context, service.id, "reopen");
    await publishSchedule(context, key);
    await publishSchedule(context, key);
    await removeSchedule(context, key);
    await removeSchedule(context, key);

    const { data } = await deliveries();
    expect(data.map(({ eventType }) => eventType).sort()).toEqual([
        "assignment.added",
        "assignment.moved",
        "assignment.removed",
        "schedule.published",
        "schedule.published",
        "schedule.removed",
    ]);
    const moved = data.find(({ eventType }) => eventType === "assignment.moved")!;
    expect(moved.payload).toMatchObject({
        data: { ...key, scheduleId: added.id, assignmentId, fromPositionId: keyboard.id, positionId: vocals.id },
    });
    expect(moved.payload).not.toHaveProperty("data.person");
    expect(data.filter(({ eventType }) => eventType === "schedule.published").map(({ payload }) => payload)).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ data: expect.objectContaining({ republished: false }) }),
            expect.objectContaining({ data: expect.objectContaining({ republished: true }) }),
        ]),
    );
});

describe("Rescheduling a published Service", () => {
    it("retains the overnight Assignments, resets responses and uses the current deadline", async () => {
        const { church, context, service, key, keyboard } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
        const alice = await regularLogin();
        const bob = await regularLogin();
        const carol = await regularLogin();
        for (const { login } of [alice, bob, carol]) {
            await linkLogin(login, church);
            await addAssignment(context, key, { personId: login.personId, positionId: keyboard.id });
        }
        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });
        const carolContext = await resolveChurchContext(carol.actor, { id: church.id });
        const published = await publishSchedule(context, key);
        const assignments = published.positions[0]!.assignments;
        const webhook = await createWebhookEndpoint(context, {
            url: "https://example.test/schedules",
            description: null,
            events: ["schedule.rescheduled"],
        });
        const aliceId = assignments[0]!.id;
        const carolId = assignments[2]!.id;
        await respondToAssignment(aliceContext, key, aliceId, { response: "confirm" });
        await respondToAssignment(carolContext, key, carolId, { response: "decline" });

        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 4 });
        await updateService(context, service.id, { name: "New name only" });
        const renamed = await getSchedule(context, key);
        expect(renamed.publishedAt).toEqual(published.publishedAt);
        expect(renamed.confirmationDeadline).toBe("2028-12-29");
        expect(renamed.positions[0]!.assignments[0]).toMatchObject({ id: aliceId, status: "confirmed" });

        const updated = await updateService(context, service.id, { localDate: "2029-01-03", startTime: "22:00", endTime: "02:00" });
        expect(updated).toMatchObject({
            localDate: "2029-01-03",
            startTime: "22:00",
            endTime: "02:00",
            endsNextDay: true,
            endsAt: new Date("2029-01-04T05:00:00Z"),
        });
        const rescheduled = await getSchedule(context, key);
        expect(rescheduled).toMatchObject({
            id: published.id,
            status: "published",
            confirmationDeadline: "2028-12-30",
            positions: [
                {
                    assignments: [
                        { id: aliceId, status: "pending", respondedAt: null },
                        { id: assignments[1]!.id, status: "pending" },
                        { id: carolId, status: "declined", respondedAt: expect.any(Date) },
                    ],
                },
                { assignments: [] },
            ],
        });
        expect(rescheduled.publishedAt!.getTime()).toBeGreaterThan(published.publishedAt!.getTime());
        expect((await listMyAssignments(aliceContext, myAssignmentsQuery.parse({}))).data[0]).toMatchObject({
            id: aliceId,
            canConfirm: true,
            confirmationDeadline: "2028-12-30",
            service: { localDate: "2029-01-03", startTime: "22:00", endTime: "02:00" },
        });
        await expect(
            respondToAssignment(aliceContext, key, aliceId, { response: "confirm", publishedAt: published.publishedAt!.toISOString() }),
        ).rejects.toMatchObject({ code: "SCHEDULE_PUBLICATION_CHANGED" });
        await respondToAssignment(aliceContext, key, aliceId, {
            response: "confirm",
            publishedAt: rescheduled.publishedAt!.toISOString(),
        });
        await updateService(context, service.id, { localDate: "2029-01-03", startTime: "22:00", endTime: "02:00" });
        const retried = await getSchedule(context, key);
        expect(retried.publishedAt).toEqual(rescheduled.publishedAt);
        expect(retried.positions[0]!.assignments[0]).toMatchObject({ id: aliceId, status: "confirmed" });
        const audit = await db.auditLog.findMany({ where: { entityId: published.id!, action: "schedule.reschedule" } });
        expect(audit).toHaveLength(1);
        expect(audit[0]!.metadata).toMatchObject({
            assignmentIds: expect.arrayContaining([aliceId, assignments[1]!.id]),
            personIds: expect.arrayContaining([alice.login.personId, bob.login.personId]),
            confirmationDeadline: "2028-12-30",
        });
        expect(audit[0]!.metadata).not.toHaveProperty("personIds", expect.arrayContaining([carol.login.personId]));
        const { data } = await listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}));
        expect(data).toMatchObject([
            {
                eventType: "schedule.rescheduled",
                payload: {
                    data: { scheduleId: published.id, from: { localDate: "2028-12-31" }, to: { localDate: "2029-01-03" } },
                },
            },
        ]);
    });

    it("serializes a change of hours with responses and protects updates by the previous app", async () => {
        const { church, context, service, key, positionId } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });
        const person = await regularLogin();
        await linkLogin(person.login, church);
        const personContext = await resolveChurchContext(person.actor, { id: church.id });
        await addAssignment(context, key, { personId: person.login.personId, positionId });
        const published = await publishSchedule(context, key);
        const assignmentId = published.positions[0]!.assignments[0]!.id;

        const [edit, response] = await Promise.allSettled([
            updateService(context, service.id, { endTime: "02:00" }),
            respondToAssignment(personContext, key, assignmentId, {
                response: "confirm",
                publishedAt: published.publishedAt!.toISOString(),
            }),
        ]);
        expect(edit.status).toBe("fulfilled");
        const reply = response.status === "rejected" ? response.reason?.code : response.status;
        expect(["fulfilled", "SCHEDULE_PUBLICATION_CHANGED"]).toContain(reply);
        const changed = await getSchedule(context, key);
        expect(changed.positions[0]!.assignments[0]).toMatchObject({ id: assignmentId, status: "pending", respondedAt: null });
        await respondToAssignment(personContext, key, assignmentId, {
            response: "confirm",
            publishedAt: changed.publishedAt!.toISOString(),
        });

        // A previous app wrote the Service's announced hours directly, without updating its Schedules.
        await db.service.update({
            where: { id: service.id },
            data: { endTime: "03:00", endsAt: new Date("2029-01-01T06:00:00Z") },
        });
        const changedByPrevious = await getSchedule(context, key);
        expect(changedByPrevious.publishedAt!.getTime()).toBeGreaterThan(changed.publishedAt!.getTime());
        expect(changedByPrevious.positions[0]!.assignments[0]).toMatchObject({ id: assignmentId, status: "pending", respondedAt: null });
        await expect(respondToAssignment(personContext, key, assignmentId, { response: "confirm" })).rejects.toMatchObject({
            code: "SCHEDULE_PUBLICATION_CHANGED",
        });

        await respondToAssignment(personContext, key, assignmentId, {
            response: "confirm",
            publishedAt: changedByPrevious.publishedAt!.toISOString(),
        });
        // Historical imports can correct the date without asking people to respond again.
        await db.service.update({
            where: { id: service.id },
            data: { localDate: "2020-01-01", startsAt: new Date("2020-01-02T02:00:00Z"), endsAt: new Date("2020-01-02T06:00:00Z") },
        });
        const historical = await getSchedule(context, key);
        expect(historical.publishedAt).toEqual(changedByPrevious.publishedAt);
        expect(historical.positions[0]!.assignments[0]).toMatchObject({ id: assignmentId, status: "confirmed" });
    });

    it("retains time review restrictions when an edit leaves hours unresolved and announces the reschedule once resolved", async () => {
        const { church, context } = await administeredChurch({ timeZone: "America/New_York" });
        await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
        const ministry = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const positionId = implicitPositionId(ministry.id);
        const service = await createService(context, {
            name: "Autumn worship",
            localDate: "2028-11-04",
            startTime: "09:00",
            endTime: "10:30",
            endsNextDay: false,
            ministries: [{ ministryId: ministry.id, positions: [{ positionId }] }],
        });
        const key = { serviceId: service.id, ministryId: ministry.id };
        const alice = await regularLogin();
        const bob = await regularLogin();
        for (const { login } of [alice, bob]) {
            await linkLogin(login, church);
            await addAssignment(context, key, { personId: login.personId, positionId });
        }
        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });
        const bobContext = await resolveChurchContext(bob.actor, { id: church.id });
        const published = await publishSchedule(context, key);
        const aliceId = published.positions[0]!.assignments[0]!.id;
        const bobId = published.positions[0]!.assignments[1]!.id;
        await respondToAssignment(aliceContext, key, aliceId, { response: "confirm" });
        await respondToAssignment(bobContext, key, bobId, { response: "decline" });
        const webhook = await createWebhookEndpoint(context, {
            url: "https://example.test/schedules",
            description: null,
            events: ["schedule.rescheduled"],
        });

        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 3 });
        const moved = await updateService(context, service.id, { localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" });
        expect(moved.timeStatus).toBe("pending");
        const pending = await getSchedule(aliceContext, key);
        expect(pending).toMatchObject({
            status: "published",
            confirmationDeadline: "2028-11-02",
            service: { timeStatus: "pending", localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" },
            positions: [
                {
                    assignments: [
                        { id: aliceId, status: "pending", respondedAt: null, canConfirm: false, canDecline: false },
                        { id: bobId, status: "declined", canConfirm: false, canDecline: false },
                    ],
                },
            ],
        });
        await expect(
            respondToAssignment(aliceContext, key, aliceId, { response: "confirm", publishedAt: pending.publishedAt!.toISOString() }),
        ).rejects.toMatchObject({ status: 409, code: "SCHEDULE_SERVICE_TIME_PENDING" });
        expect(await db.auditLog.findMany({ where: { entityId: published.id!, action: "schedule.reschedule" } })).toHaveLength(0);
        expect((await listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}))).data).toHaveLength(0);

        await resolveServiceTime(context, service.id, { start: { kind: "offset", offset: "-04:00" } });
        const resolved = await getSchedule(aliceContext, key);
        expect(resolved).toMatchObject({
            confirmationDeadline: "2028-11-02",
            service: { timeStatus: "resolved", localDate: "2028-11-05", startTime: "01:30", endTime: "03:00" },
            positions: [
                {
                    assignments: [
                        { id: aliceId, status: "pending", canConfirm: true },
                        { id: bobId, status: "declined", canConfirm: false, canDecline: false },
                    ],
                },
            ],
        });
        const audit = await db.auditLog.findMany({ where: { entityId: published.id!, action: "schedule.reschedule" } });
        expect(audit).toHaveLength(1);
        expect(audit[0]!.metadata).toMatchObject({
            from: { localDate: "2028-11-04", startTime: "09:00", endTime: "10:30", endsNextDay: false },
            to: { localDate: "2028-11-05", startTime: "01:30", endTime: "03:00", endsNextDay: false },
            personIds: [alice.login.personId],
        });
        expect((await listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}))).data).toMatchObject([
            {
                eventType: "schedule.rescheduled",
                payload: { data: { scheduleId: published.id, from: { localDate: "2028-11-04" }, to: { localDate: "2028-11-05" } } },
            },
        ]);
        await respondToAssignment(aliceContext, key, aliceId, { response: "confirm", publishedAt: resolved.publishedAt!.toISOString() });
        await expect(
            respondToAssignment(bobContext, key, bobId, { response: "confirm", publishedAt: resolved.publishedAt!.toISOString() }),
        ).rejects.toMatchObject({ code: "SCHEDULE_ASSIGNMENT_DECLINED" });
    });

    it("does not reschedule a published Schedule while its Service is cancelled", async () => {
        const { church, context, service, key, positionId } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
        const person = await regularLogin();
        await linkLogin(person.login, church);
        const personContext = await resolveChurchContext(person.actor, { id: church.id });
        await addAssignment(context, key, { personId: person.login.personId, positionId });
        const published = await publishSchedule(context, key);
        const assignmentId = published.positions[0]!.assignments[0]!.id;
        await respondToAssignment(personContext, key, assignmentId, { response: "confirm" });
        const webhook = await createWebhookEndpoint(context, {
            url: "https://example.test/schedules",
            description: null,
            events: ["schedule.rescheduled"],
        });

        await changeServiceStatus(context, service.id, "cancel");
        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 4 });
        await updateService(context, service.id, { localDate: "2029-01-03", startTime: "22:00", endTime: "02:00" });

        const stillCancelled = await getSchedule(personContext, key);
        expect(stillCancelled).toMatchObject({
            status: "published",
            publishedAt: published.publishedAt,
            confirmationDeadline: "2028-12-29",
            service: { status: "cancelled", localDate: "2029-01-03", startTime: "22:00", endTime: "02:00" },
            positions: [{ assignments: [{ id: assignmentId, status: "confirmed", canDecline: false }] }],
        });
        expect(await db.auditLog.findMany({ where: { entityId: published.id!, action: "schedule.reschedule" } })).toHaveLength(0);
        expect((await listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}))).data).toHaveLength(0);
        await expect(respondToAssignment(personContext, key, assignmentId, { response: "decline" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_CANCELLED",
        });
    });
});

describe("Reconciling time zone rules with published Schedules", () => {
    afterEach(() => vi.useRealTimers());

    it("refreshes upcoming Assignments before Home exposes stale hours and response actions", async () => {
        const { church, context } = await administeredChurch({ timeZone: "America/New_York" });
        await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
        const ministry = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const positionId = implicitPositionId(ministry.id);
        const unresolved = await createService(context, {
            name: "Autumn worship",
            localDate: "2028-11-05",
            startTime: "01:30",
            endTime: "03:00",
            endsNextDay: false,
            ministries: [{ ministryId: ministry.id, positions: [{ positionId }] }],
        });
        const service = await resolveServiceTime(context, unresolved.id, { start: { kind: "offset", offset: "-04:00" } });
        const key = { serviceId: service.id, ministryId: ministry.id };
        const person = await regularLogin();
        await linkLogin(person.login, church);
        const personContext = await resolveChurchContext(person.actor, { id: church.id });
        await addAssignment(context, key, { personId: person.login.personId, positionId });
        const published = await publishSchedule(context, key);
        const assignmentId = published.positions[0]!.assignments[0]!.id;
        await respondToAssignment(personContext, key, assignmentId, { response: "confirm" });

        // A previous runtime treated this announced hour as unique and wrote after the startup scan.
        await db.service.update({
            where: { id: service.id },
            data: { timeRulesVersion: "2000a", startOffsetChosen: false },
        });

        const home = await listMyAssignments(personContext, myAssignmentsQuery.parse({}));
        expect(home.data).toMatchObject([
            {
                id: assignmentId,
                status: "confirmed",
                publishedAt: published.publishedAt,
                confirmationDeadline: "2028-11-03",
                canDecline: false,
                service: { timeStatus: "pending" },
            },
        ]);
        await expect(respondToAssignment(personContext, key, assignmentId, { response: "decline" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_TIME_PENDING",
        });
        await resolveServiceTime(context, service.id, { start: { kind: "offset", offset: "-05:00" } });
        const recovered = await listMyAssignments(personContext, myAssignmentsQuery.parse({}));
        expect(recovered.data).toMatchObject([
            {
                id: assignmentId,
                status: "confirmed",
                publishedAt: published.publishedAt,
                confirmationDeadline: "2028-11-03",
                canDecline: true,
                service: { timeStatus: "resolved" },
            },
        ]);
    });

    it("keeps the announced deadline and responses while the reconciled end moves the response cutoff", async () => {
        const { church, context, service, key, positionId } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
        const person = await regularLogin();
        await linkLogin(person.login, church);
        const personContext = await resolveChurchContext(person.actor, { id: church.id });
        await addAssignment(context, key, { personId: person.login.personId, positionId });
        const published = await publishSchedule(context, key);
        const assignmentId = published.positions[0]!.assignments[0]!.id;
        const confirmed = await respondToAssignment(personContext, key, assignmentId, { response: "confirm" });
        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 4 });
        const rules = {
            version: "9998a",
            resolve: (date: Parameters<typeof localHour>[0], time: string, zone: string) => {
                const hour = localHour(date, time, zone);
                return { ...hour, instant: hour.instant && new Date(hour.instant.getTime() + 3_600_000) };
            },
        };
        await Promise.all([reconcileChurchServiceTimeZoneRules(church.id, rules), reconcileChurchServiceTimeZoneRules(church.id, rules)]);
        expect(await getService(context, service.id)).toMatchObject({
            localDate: "2028-12-31",
            startTime: "23:00",
            endTime: "01:00",
            endsNextDay: true,
            startsAt: new Date("2029-01-01T03:00:00Z"),
            endsAt: new Date("2029-01-01T05:00:00Z"),
        });
        expect(await getSchedule(context, key)).toMatchObject({
            publishedAt: published.publishedAt,
            confirmationDeadline: "2028-12-29",
            positions: [
                {
                    assignments: [
                        {
                            id: assignmentId,
                            status: "confirmed",
                            respondedAt: confirmed.positions[0]!.assignments[0]!.respondedAt,
                        },
                    ],
                },
            ],
        });

        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2029-01-01T04:59:59.999Z"));
        expect((await listMyAssignments(personContext, myAssignmentsQuery.parse({}))).data[0]).toMatchObject({
            id: assignmentId,
            canDecline: true,
            service: { hasStarted: true },
        });
        await respondToAssignment(personContext, key, assignmentId, { response: "decline" });
        vi.setSystemTime(new Date("2029-01-01T05:00:00Z"));
        expect((await listMyAssignments(personContext, myAssignmentsQuery.parse({}))).data).toEqual([]);
        await expect(respondToAssignment(personContext, key, assignmentId, { response: "decline" })).rejects.toMatchObject({
            code: "SCHEDULE_SERVICE_ENDED",
        });
    });

    it("suspends responses for a newly ambiguous hour and preserves them when resolved by offset", async () => {
        const { church, context, service, key, positionId } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
        const person = await regularLogin();
        await linkLogin(person.login, church);
        const personContext = await resolveChurchContext(person.actor, { id: church.id });
        await addAssignment(context, key, { personId: person.login.personId, positionId });
        const published = await publishSchedule(context, key);
        const assignmentId = published.positions[0]!.assignments[0]!.id;
        await respondToAssignment(personContext, key, assignmentId, { response: "confirm" });
        const webhook = await createWebhookEndpoint(context, {
            url: "https://example.test/schedules",
            description: null,
            events: ["schedule.rescheduled"],
        });

        const ambiguousRules = {
            version: "9998a",
            resolve: (date: Parameters<typeof localHour>[0], time: string, zone: string) => {
                const hour = localHour(date, time, zone);
                return time === "23:00" ? { ...hour, instant: null, offsets: ["-02:00", "-03:00"] } : hour;
            },
        };
        await reconcileChurchServiceTimeZoneRules(church.id, ambiguousRules);
        expect(await getSchedule(personContext, key)).toMatchObject({
            publishedAt: published.publishedAt,
            confirmationDeadline: "2028-12-29",
            service: { timeStatus: "pending" },
            positions: [{ assignments: [{ id: assignmentId, status: "confirmed", canDecline: false }] }],
        });
        await expect(respondToAssignment(personContext, key, assignmentId, { response: "decline" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_TIME_PENDING",
        });

        await resolveServiceTime(context, service.id, { start: { kind: "offset", offset: "-03:00" } });
        expect(await getSchedule(personContext, key)).toMatchObject({
            publishedAt: published.publishedAt,
            confirmationDeadline: "2028-12-29",
            service: { timeStatus: "resolved", startTime: "23:00", endTime: "01:00" },
            positions: [{ assignments: [{ id: assignmentId, status: "confirmed", canDecline: true }] }],
        });
        expect(await db.auditLog.findMany({ where: { entityId: published.id!, action: "schedule.reschedule" } })).toHaveLength(0);
        expect((await listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}))).data).toHaveLength(0);
    });

    it("retains confirmation through an interrupted reconciliation and withholds reschedule events until both endpoints resolve", async () => {
        const { church, context, service, key, positionId } = await fixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false, confirmationDeadlineDays: 2 });
        const alice = await regularLogin();
        const bob = await regularLogin();
        for (const { login } of [alice, bob]) {
            await linkLogin(login, church);
            await addAssignment(context, key, { personId: login.personId, positionId });
        }
        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });
        const bobContext = await resolveChurchContext(bob.actor, { id: church.id });
        const published = await publishSchedule(context, key);
        const aliceId = published.positions[0]!.assignments[0]!.id;
        const bobId = published.positions[0]!.assignments[1]!.id;
        await respondToAssignment(aliceContext, key, aliceId, { response: "confirm" });
        await respondToAssignment(bobContext, key, bobId, { response: "decline" });
        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 4 });
        const webhook = await createWebhookEndpoint(context, {
            url: "https://example.test/schedules",
            description: null,
            events: ["schedule.rescheduled"],
        });

        const rules = {
            version: "9998a",
            resolve: (date: Parameters<typeof localHour>[0], time: string, zone: string) => {
                const hour = localHour(date, time, zone);
                if (time === "23:00") return { ...hour, instant: null, offsets: ["-02:00", "-03:00"] };
                return time === "01:00" ? { ...hour, instant: null } : hour;
            },
        };
        await expect(
            reconcileChurchServiceTimeZoneRules(church.id, {
                ...rules,
                resolve: (date, time, zone) => {
                    if (time === "01:00") throw new Error("Interrupted time rules");
                    return rules.resolve(date, time, zone);
                },
            }),
        ).rejects.toThrow("Interrupted time rules");
        expect(await getSchedule(context, key)).toMatchObject({
            publishedAt: published.publishedAt,
            service: { timeStatus: "resolved" },
        });
        await reconcileChurchServiceTimeZoneRules(church.id, rules);
        await reconcileChurchServiceTimeZoneRules(church.id, rules);
        const pending = await getSchedule(aliceContext, key);
        expect(pending).toMatchObject({
            status: "published",
            publishedAt: published.publishedAt,
            confirmationDeadline: "2028-12-29",
            service: { timeStatus: "pending" },
            positions: [
                {
                    assignments: [
                        { id: aliceId, status: "confirmed", canDecline: false },
                        { id: bobId, status: "declined" },
                    ],
                },
            ],
        });
        await expect(respondToAssignment(aliceContext, key, aliceId, { response: "decline" })).rejects.toMatchObject({
            code: "SCHEDULE_SERVICE_TIME_PENDING",
        });

        // Replacing only the skipped end while the repeated start is still pending keeps responses suspended and withholds the event.
        await resolveServiceTime(context, service.id, { end: { kind: "time", time: "02:30" } });
        const partial = await getSchedule(aliceContext, key);
        expect(partial).toMatchObject({
            confirmationDeadline: "2028-12-27",
            service: { timeStatus: "pending", endTime: "02:30" },
            positions: [
                {
                    assignments: [
                        { id: aliceId, status: "pending", canConfirm: false, respondedAt: null },
                        { id: bobId, status: "declined", canConfirm: false, canDecline: false },
                    ],
                },
            ],
        });
        await expect(
            respondToAssignment(aliceContext, key, aliceId, { response: "confirm", publishedAt: partial.publishedAt!.toISOString() }),
        ).rejects.toMatchObject({ status: 409, code: "SCHEDULE_SERVICE_TIME_PENDING" });
        expect(await db.auditLog.findMany({ where: { entityId: published.id!, action: "schedule.reschedule" } })).toHaveLength(0);
        expect((await listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}))).data).toHaveLength(0);

        await resolveServiceTime(context, service.id, { start: { kind: "offset", offset: "-03:00" } });
        const recovered = await getSchedule(aliceContext, key);
        expect(recovered).toMatchObject({
            confirmationDeadline: "2028-12-27",
            service: { timeStatus: "resolved", endTime: "02:30" },
            positions: [
                {
                    assignments: [
                        { status: "pending", id: aliceId, canConfirm: true, respondedAt: null },
                        { status: "declined", id: bobId, canConfirm: false, canDecline: false },
                    ],
                },
            ],
        });
        const audit = await db.auditLog.findMany({ where: { entityId: published.id!, action: "schedule.reschedule" } });
        expect(audit).toHaveLength(1);
        expect(audit[0]!.metadata).toMatchObject({
            from: { localDate: "2028-12-31", startTime: "23:00", endTime: "01:00", endsNextDay: true },
            to: { localDate: "2028-12-31", startTime: "23:00", endTime: "02:30", endsNextDay: true },
            personIds: [alice.login.personId],
        });
        expect((await listWebhookDeliveries(context, webhook.id, listWebhookDeliveriesQuery.parse({}))).data).toHaveLength(1);
        await expect(
            respondToAssignment(aliceContext, key, aliceId, {
                response: "confirm",
                publishedAt: published.publishedAt!.toISOString(),
            }),
        ).rejects.toMatchObject({ code: "SCHEDULE_PUBLICATION_CHANGED" });
        await respondToAssignment(aliceContext, key, aliceId, {
            response: "confirm",
            publishedAt: recovered.publishedAt!.toISOString(),
        });
        await expect(
            respondToAssignment(bobContext, key, bobId, {
                response: "confirm",
                publishedAt: recovered.publishedAt!.toISOString(),
            }),
        ).rejects.toMatchObject({ code: "SCHEDULE_ASSIGNMENT_DECLINED" });
    });
});

describe("Cancelling, reopening and republishing Schedules", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("keeps published Schedules visible as cancelled with responses suspended, records cancellation metadata, recovers as Drafts and republishes with reset responses", async () => {
        const { church, context, service, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, {
            requireConsent: true,
            confirmationDeadlineDays: 2,
            dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
        });
        const notice = await publishNotice(context, {});

        const alice = await regularLogin({ name: "Alice Confirmed", email: "alice-cr@example.com" });
        const bob = await regularLogin({ name: "Bob Pending", email: "bob-cr@example.com" });
        const carol = await regularLogin({ name: "Carol Declined", email: "carol-cr@example.com" });
        const member = await regularLogin({ name: "Ordinary Viewer", email: "viewer-cr@example.com" });
        await linkLogin(alice.login, church);
        await linkLogin(bob.login, church);
        await linkLogin(carol.login, church);
        await linkLogin(member.login, church);
        await giveOwnConsent(alice.actor, church.id, { version: notice.number, language: "pt-BR" });
        await giveOwnConsent(carol.actor, church.id, { version: notice.number, language: "pt-BR" });

        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });
        const carolContext = await resolveChurchContext(carol.actor, { id: church.id });
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        const instanceAdmin = await instanceAdministrator();
        const instanceContext = await resolveChurchContext(instanceAdmin.actor, { id: church.id });

        // Override target on Keyboard from 2 to 3, staff Alice (Keyboard), Bob (Keyboard, awaiting consent), Carol (Vocals), and publish.
        await saveCoverage(context, key, { positionId: keyboard.id, targetOverride: 3 });
        await addAssignment(context, key, { personId: alice.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: bob.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: carol.login.personId, positionId: vocals.id });
        const published = await publishSchedule(context, key);
        expect(published.confirmationDeadline).toBe("2028-12-29");

        const aliceId = published.positions
            .find(({ positionId }) => positionId === keyboard.id)!
            .assignments.find(({ person }) => person?.personId === alice.login.personId)!.id;
        const bobId = published.positions
            .find(({ positionId }) => positionId === keyboard.id)!
            .assignments.find(({ person }) => person?.personId === bob.login.personId)!.id;
        const carolId = published.positions.find(({ positionId }) => positionId === vocals.id)!.assignments[0]!.id;

        await respondToAssignment(aliceContext, key, aliceId, { response: "confirm" });
        await respondToAssignment(carolContext, key, carolId, { response: "decline" });

        // Cancel the future Service concurrently and sequentially — idempotent with one cancellation audit.
        const [firstCancel, secondCancel] = await Promise.all([
            changeServiceStatus(context, service.id, "cancel"),
            changeServiceStatus(context, service.id, "cancel"),
        ]);
        expect(firstCancel.status).toBe("cancelled");
        expect(secondCancel.status).toBe("cancelled");
        await changeServiceStatus(context, service.id, "cancel");

        // Published Schedule remains visibly cancelled to everyone with responses suspended.
        const cancelledMemberView = await getSchedule(memberContext, key);
        expect(cancelledMemberView).toMatchObject({
            id: published.id,
            status: "published",
            service: { status: "cancelled" },
        });
        const cancelledAliceView = await getSchedule(aliceContext, key);
        expect(
            cancelledAliceView.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments.find(({ id }) => id === aliceId),
        ).toMatchObject({ status: "confirmed", canConfirm: false, canDecline: false });
        expect((await listSchedules(memberContext, month("2028-12"))).data[0]).toMatchObject({
            service: { id: service.id, status: "cancelled" },
            ministries: [{ ministryId: key.ministryId, status: "published" }],
        });
        expect((await listMyAssignments(aliceContext, myAssignmentsQuery.parse({}))).data[0]).toMatchObject({
            id: aliceId,
            status: "confirmed",
            canConfirm: false,
            canDecline: false,
            needsResponse: false,
            service: { status: "cancelled" },
        });
        await expect(respondToAssignment(aliceContext, key, aliceId, { response: "decline" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_SERVICE_CANCELLED",
        });

        // Cancellation recorded once with active affected people (Alice + awaiting-consent Bob), excluding Declined Carol.
        const cancelAudits = await db.auditLog.findMany({
            where: { churchId: church.id, action: "schedule.service_cancelled", entityId: published.id },
        });
        expect(cancelAudits).toHaveLength(1);
        expect(cancelAudits[0]!.metadata).toEqual({
            serviceId: key.serviceId,
            ministryId: key.ministryId,
            cancelledAt: expect.any(String),
            assignmentIds: expect.arrayContaining([aliceId, bobId]),
            personIds: expect.arrayContaining([alice.login.personId, bob.login.personId]),
            awaitingConsentPersonIds: [bob.login.personId],
        });
        expect((cancelAudits[0]!.metadata as { personIds: string[] }).personIds).not.toContain(carol.login.personId);

        // Change confirmation deadline setting to 4 days before reopening -> republication will use 4 days (2028-12-27)!
        await updateChurch(context.actor, church.id, { confirmationDeadlineDays: 4 });

        // Reopen the Service concurrently and sequentially: published Schedule recovers once as a private Draft!
        const [firstReopen, secondReopen] = await Promise.all([
            changeServiceStatus(context, service.id, "reopen"),
            changeServiceStatus(context, service.id, "reopen"),
        ]);
        expect(firstReopen.status).toBe("scheduled");
        expect(secondReopen.status).toBe("scheduled");
        await changeServiceStatus(context, service.id, "reopen");

        const reopenAudits = await db.auditLog.findMany({
            where: { churchId: church.id, action: "schedule.reopen_draft", entityId: published.id },
        });
        expect(reopenAudits).toHaveLength(1);

        // Ordinary Draft permissions apply: members get 403 and hidden from month/Home; Instance admin sees absent; manager sees Draft with preserved override!
        await expect(getSchedule(memberContext, key)).rejects.toMatchObject({ status: 403 });
        expect((await listSchedules(memberContext, month("2028-12"))).data).toEqual([]);
        expect((await listMyAssignments(aliceContext, myAssignmentsQuery.parse({}))).data).toEqual([]);
        expect(await getSchedule(instanceContext, key)).toMatchObject({ id: null, status: "absent", canEdit: false });

        const recoveredDraft = await getSchedule(context, key);
        expect(recoveredDraft).toMatchObject({
            id: published.id,
            status: "draft",
            publishedAt: null,
            confirmationDeadline: null,
            canEdit: true,
            canDiscard: true,
            canRemove: false,
            canPublish: true,
            positions: [
                { positionId: keyboard.id, target: 3, targetOverride: 3, vacancies: 1, excess: 0 },
                { positionId: vocals.id, target: 1, vacancies: 1, excess: 0 },
            ],
        });

        // Monthly preview counts only active retained Assignments (2: Alice + Bob, excluding Declined Carol) and uses new 4-day deadline.
        const preview = await previewMonthlyPublication(context, { month: "2028-12", ministryId: key.ministryId });
        expect(preview.ready).toEqual([
            expect.objectContaining({
                scheduleId: published.id,
                assignmentCount: 2,
                vacancies: 2,
                confirmationDeadline: "2028-12-27",
            }),
        ]);

        // Republish: retained Pending (Bob) and previously Confirmed (Alice) become Pending with cleared respondedAt; Carol stays Declined & out of active roster!
        const republished = await publishSchedule(context, key);
        expect(republished).toMatchObject({
            id: published.id,
            status: "published",
            confirmationDeadline: "2028-12-27",
            positions: [
                {
                    positionId: keyboard.id,
                    target: 3,
                    vacancies: 1,
                    excess: 0,
                    assignments: [
                        expect.objectContaining({ id: aliceId, status: "pending", respondedAt: null }),
                        expect.objectContaining({ id: bobId, status: "pending", respondedAt: null }),
                    ],
                },
                {
                    positionId: vocals.id,
                    target: 1,
                    vacancies: 1,
                    excess: 0,
                    assignments: [expect.objectContaining({ id: carolId, status: "declined" })],
                },
            ],
        });

        // Republish audit marks republished: true and includes only Alice + Bob (never Carol).
        const publishAudits = await db.auditLog.findMany({
            where: { churchId: church.id, action: "schedule.publish", entityId: published.id },
            orderBy: { createdAt: "asc" },
        });
        expect(publishAudits).toHaveLength(2);
        expect(publishAudits[0]!.metadata).toMatchObject({ republished: false });
        expect(publishAudits[1]!.metadata).toMatchObject({
            republished: true,
            confirmationDeadline: "2028-12-27",
            assignmentIds: expect.arrayContaining([aliceId, bobId]),
            personIds: expect.arrayContaining([alice.login.personId, bob.login.personId]),
        });
        expect((publishAudits[1]!.metadata as { personIds: string[] }).personIds).not.toContain(carol.login.personId);

        // A response sent before cancellation cannot be replayed against the new publication.
        await expect(respondToAssignment(aliceContext, key, aliceId, { response: "confirm" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PUBLICATION_CHANGED",
        });
        await expect(
            respondToAssignment(aliceContext, key, aliceId, { response: "confirm", publishedAt: published.publishedAt!.toISOString() }),
        ).rejects.toMatchObject({ status: 409, code: "SCHEDULE_PUBLICATION_CHANGED" });
        await expect(
            respondToAssignment(aliceContext, key, aliceId, { response: "confirm", publishedAt: republished.publishedAt!.toISOString() }),
        ).resolves.toMatchObject({
            status: "published",
        });
        await expect(
            respondToAssignment(carolContext, key, carolId, { response: "confirm", publishedAt: republished.publishedAt!.toISOString() }),
        ).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_ASSIGNMENT_DECLINED",
        });
    });

    it("keeps the communicated name of a declined Position removed before republication", async () => {
        const { church, context, service, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const memberContext = await resolveChurchContext(member.actor, { id: church.id });
        const other = await personWithoutLogin(church);
        await addAssignment(context, key, { personId: member.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: other.person.id, positionId: vocals.id });
        const published = await publishSchedule(context, key);
        const assignmentId = published.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]!.id;
        await respondToAssignment(memberContext, key, assignmentId, { response: "decline" });
        await changeServiceStatus(context, service.id, "cancel");
        await changeServiceStatus(context, service.id, "reopen");
        await updateService(context, service.id, {
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: vocals.id }] }],
        });

        const republished = await publishSchedule(context, key);
        expect(republished.positions.map(({ positionId }) => positionId)).toEqual([vocals.id]);
        expect((await listMyAssignments(memberContext, myAssignmentsQuery.parse({}))).data).toEqual([
            expect.objectContaining({ id: assignmentId, status: "declined", positionName: "Keyboard" }),
        ]);
        expect(await exportPersonData(context, member.login.personId)).toMatchObject({
            assignments: [
                expect.objectContaining({ id: assignmentId, status: "declined", position: { id: keyboard.id, name: "Keyboard" } }),
            ],
        });
    });

    it("preserves publication boundaries and declined names written by the previous app version", async () => {
        const { church, context, service, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });
        const declined = await regularLogin();
        const retained = await regularLogin();
        await linkLogin(declined.login, church);
        await linkLogin(retained.login, church);
        const declinedContext = await resolveChurchContext(declined.actor, { id: church.id });
        const retainedContext = await resolveChurchContext(retained.actor, { id: church.id });
        await addAssignment(context, key, { personId: declined.login.personId, positionId: keyboard.id });
        await addAssignment(context, key, { personId: retained.login.personId, positionId: vocals.id });
        const published = await publishSchedule(context, key);
        const declinedId = published.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]!.id;
        const retainedId = published.positions.find(({ positionId }) => positionId === vocals.id)!.assignments[0]!.id;

        // The previous app writes the response and replaces the current snapshot without either new column.
        await db.assignment.update({ where: { id: declinedId }, data: { status: "declined", respondedAt: new Date() } });
        await changeServiceStatus(context, service.id, "cancel");
        await db.$transaction([
            db.service.update({ where: { id: service.id }, data: { cancelledAt: null } }),
            db.schedule.update({ where: { id: published.id! }, data: { status: "draft", publishedPositions: Prisma.DbNull } }),
        ]);
        await updateService(context, service.id, {
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: vocals.id }] }],
        });
        await db.schedule.update({
            where: { id: published.id! },
            data: {
                status: "published",
                publishedAt: published.publishedAt,
                publishedPositions: [{ positionId: vocals.id, name: vocals.name, target: 1 }],
            },
        });

        await expect(respondToAssignment(retainedContext, key, retainedId, { response: "confirm" })).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_PUBLICATION_CHANGED",
        });
        expect((await getSchedule(context, key)).publishedAt!.getTime()).toBeGreaterThan(published.publishedAt!.getTime());
        expect((await listMyAssignments(declinedContext, myAssignmentsQuery.parse({}))).data).toEqual([
            expect.objectContaining({ id: declinedId, status: "declined", positionName: "Keyboard" }),
        ]);
    });

    it("enforces Draft publication blockers on a reopened Schedule (empty active roster, Position review, pending time) and started Service rules", async () => {
        const { church, context, service, key, keyboard, vocals } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });

        const alice = await regularLogin({ name: "Alice Only" });
        await linkLogin(alice.login, church);
        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });

        // 1. If everyone declined before cancel, reopening yields a Draft with 0 active Assignments -> blocked by noAssignments!
        await addAssignment(context, key, { personId: alice.login.personId, positionId: keyboard.id });
        const published = await publishSchedule(context, key);
        const aliceId = published.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]!.id;
        await respondToAssignment(aliceContext, key, aliceId, { response: "decline" });

        await changeServiceStatus(context, service.id, "cancel");
        await changeServiceStatus(context, service.id, "reopen");

        const emptyDraft = await getSchedule(context, key);
        expect(emptyDraft).toMatchObject({
            status: "draft",
            canPublish: false,
            publishBlockers: ["noAssignments"],
        });
        await expect(publishSchedule(context, key)).rejects.toMatchObject({
            status: 409,
            code: "SCHEDULE_NOT_PUBLISHABLE",
            details: { blockers: ["noAssignments"] },
        });

        // Re-assign Alice on Vocals (still in Draft), archive Vocals -> planNeedsReview blocks republication!
        await addAssignment(context, key, { personId: alice.login.personId, positionId: vocals.id });
        await archivePosition(context, key.ministryId, vocals.id);
        expect(await getSchedule(context, key)).toMatchObject({
            status: "draft",
            canPublish: false,
            planNeedsReview: true,
            publishBlockers: ["planNeedsReview"],
        });

        // 2. Service with pending hours (moved to a repeated DST hour after reopen) blocks republication with serviceTimePending!
        const ny = await administeredChurch({ timeZone: "America/New_York" });
        await updateChurch(ny.context.actor, ny.church.id, { requireConsent: false });
        const nyMusic = await createMinistry(ny.context, { name: "Music", icon: "users", description: null });
        const nyPos = implicitPositionId(nyMusic.id);
        await linkLogin(alice.login, ny.church);
        const nyService = await createService(ny.context, {
            name: "NY Sabbath",
            localDate: "2028-11-04",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: nyMusic.id, positions: [{ positionId: nyPos }] }],
        });
        const nyKey = { serviceId: nyService.id, ministryId: nyMusic.id };
        await addAssignment(ny.context, nyKey, { personId: alice.login.personId, positionId: nyPos });
        await publishSchedule(ny.context, nyKey);
        await changeServiceStatus(ny.context, nyService.id, "cancel");
        await changeServiceStatus(ny.context, nyService.id, "reopen");
        // Move reopened Service to a repeated DST hour -> pending time blocks republication until resolved.
        await updateService(ny.context, nyService.id, { localDate: "2028-11-05", startTime: "01:30", endTime: "02:30" });
        expect(await getSchedule(ny.context, nyKey)).toMatchObject({
            status: "draft",
            canPublish: false,
            publishBlockers: ["serviceTimePending"],
        });

        // 3. Existing restrictions on started Services still apply (cannot cancel or reopen once started).
        const lateService = await createService(context, {
            name: "Soon Starting",
            localDate: "2028-12-10",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: key.ministryId, positions: [{ positionId: keyboard.id }] }],
        });
        const lateKey = { serviceId: lateService.id, ministryId: key.ministryId };
        await addAssignment(context, lateKey, { personId: alice.login.personId, positionId: keyboard.id });
        await publishSchedule(context, lateKey);

        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2028-12-10T12:00:00.000Z")); // 09:00 America/Sao_Paulo
        await expect(changeServiceStatus(context, lateService.id, "cancel")).rejects.toMatchObject({
            status: 409,
            code: "SERVICE_STARTED",
        });
    });

    it("serializes Service cancellation concurrent with a response consistently", async () => {
        const { church, context, service, key, keyboard } = await scheduleFixtures();
        await updateChurch(context.actor, church.id, { requireConsent: false });

        const alice = await regularLogin({ name: "Alice Concurrent" });
        await linkLogin(alice.login, church);
        const aliceContext = await resolveChurchContext(alice.actor, { id: church.id });

        await addAssignment(context, key, { personId: alice.login.personId, positionId: keyboard.id });
        const published = await publishSchedule(context, key);
        const aliceId = published.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]!.id;

        const [cancelOutcome, respondOutcome] = await Promise.allSettled([
            changeServiceStatus(context, service.id, "cancel"),
            respondToAssignment(aliceContext, key, aliceId, { response: "confirm" }),
        ]);

        expect(cancelOutcome.status).toBe("fulfilled");
        const respondTag =
            respondOutcome.status === "rejected" ? `${respondOutcome.reason?.status}:${respondOutcome.reason?.code}` : "fulfilled";
        expect(["fulfilled", "409:SCHEDULE_SERVICE_CANCELLED"]).toContain(respondTag);

        const after = await getSchedule(context, key);
        expect(after).toMatchObject({
            id: published.id,
            status: "published",
            service: { status: "cancelled" },
        });
        const expectedStatus = respondOutcome.status === "fulfilled" ? "confirmed" : "pending";
        expect(after.positions.find(({ positionId }) => positionId === keyboard.id)!.assignments[0]).toMatchObject({
            id: aliceId,
            status: expectedStatus,
            canConfirm: false,
            canDecline: false,
        });
        expect(
            await db.auditLog.count({ where: { churchId: church.id, action: "schedule.service_cancelled", entityId: published.id } }),
        ).toBe(1);
    });
});
