import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { changeServiceStatus, createService, updateService } from "@/features/services/service";
import { implicitPositionId } from "@/features/services/plan";
import {
    administeredChurch,
    apiKeyActorFor,
    deactivateLink,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    regularLogin,
    unavailabilityRow,
} from "@/test/db/factories";
import { queuedEmails } from "@/test/db/emails";
import { listSchedulesQuery, myAssignmentsQuery, scheduleCandidatesQuery } from "./schemas";
import {
    addAssignment,
    getSchedule,
    listMyAssignments,
    listScheduleCandidates,
    listSchedules,
    previewMonthlyPublication,
    publishMonthSchedules,
    publishSchedule,
    respondToAssignment,
} from "./service";

// Conflicts (GLOSSARY.md) through the Schedules service: recomputed on every read, never stored.

beforeEach(() => vi.setSystemTime(new Date("2028-11-08T12:00:00Z")));
afterEach(() => vi.useRealTimers());

/** A Church (São Paulo unless told otherwise) with Sound, led by Sam; Lee has a login and an active Link. */
async function fixtures(overrides: Parameters<typeof administeredChurch>[0] = {}) {
    const { church, context } = await administeredChurch(overrides);
    const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
    const login = async (name: string) => {
        const user = await regularLogin({ name });
        const link = await linkLogin(user.login, church);
        return { ...user, link };
    };
    const [sam, lee] = await Promise.all([login("Sam Sound"), login("Lee Login")]);
    await nameMinistryLeader(context, sound.id, { personId: sam.login.personId });
    const leader = await resolveChurchContext(sam.actor, { id: church.id });
    /** A Service planning Sound, on a local date and hours */
    const service = (localDate: string, startTime: string, endTime: string, endsNextDay = false) =>
        createService(context, {
            name: `Service ${localDate} ${startTime}`,
            localDate,
            startTime,
            endTime,
            endsNextDay,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitPositionId(sound.id) }] }],
        });
    /** Assigns the person in the Service's Sound Schedule (a Draft) and returns the Schedule key */
    const assign = async (serviceId: string, personId: string) => {
        const key = { serviceId, ministryId: sound.id };
        await addAssignment(context, key, { personId, positionId: implicitPositionId(sound.id) });
        return key;
    };
    return { church, context, sound, sam, lee, leader, service, assign };
}

const conflictsOf = (schedule: Awaited<ReturnType<typeof getSchedule>>) =>
    schedule.positions.flatMap(({ assignments }) => assignments.map(({ conflicts }) => conflicts));

describe("Unavailable Conflicts in the Schedule", () => {
    it("marks an Assignment whose Person is unavailable then, comparing local intervals as half-open", async () => {
        const { lee, leader, service, assign } = await fixtures();
        const window = await unavailabilityRow(
            { personId: lee.login.personId },
            { startDate: "2028-11-15", startTime: "19:00", endTime: "21:00" },
        );
        const evening = await assign((await service("2028-11-15", "19:00", "20:00")).id, lee.login.personId);
        const later = await assign((await service("2028-11-15", "21:00", "22:00")).id, lee.login.personId);
        expect(conflictsOf(await getSchedule(leader, evening))).toEqual([[{ kind: "unavailable", unavailabilityId: window.id }]]);
        expect(conflictsOf(await getSchedule(leader, later))).toEqual([[]]);
    });

    it("reads an all-day range on the next day of a Service ending after midnight", async () => {
        const { lee, leader, service, assign } = await fixtures();
        const sunday = await unavailabilityRow({ personId: lee.login.personId }, { startDate: "2028-11-19" });
        const key = await assign((await service("2028-11-18", "23:00", "01:00", true)).id, lee.login.personId);
        expect(conflictsOf(await getSchedule(leader, key))).toEqual([[{ kind: "unavailable", unavailabilityId: sunday.id }]]);
    });

    it("holds a weekly one on its weekday until its end date", async () => {
        const { lee, leader, service, assign } = await fixtures();
        const wednesdays = await unavailabilityRow(
            { personId: lee.login.personId },
            { kind: "weekly", startDate: "2028-11-08", weekday: 3, endDate: "2028-11-22" },
        );
        const within = await assign((await service("2028-11-22", "19:00", "21:00")).id, lee.login.personId);
        const after = await assign((await service("2028-11-29", "19:00", "21:00")).id, lee.login.personId);
        const otherDay = await assign((await service("2028-11-23", "19:00", "21:00")).id, lee.login.personId);
        expect(conflictsOf(await getSchedule(leader, within))).toEqual([[{ kind: "unavailable", unavailabilityId: wednesdays.id }]]);
        expect(conflictsOf(await getSchedule(leader, after))).toEqual([[]]);
        expect(conflictsOf(await getSchedule(leader, otherDay))).toEqual([[]]);
    });

    it("holds hours at the same local time across a DST change, and matches a pending Service time by its date", async () => {
        vi.setSystemTime(new Date("2028-11-01T12:00:00Z"));
        const { lee, leader, service, assign } = await fixtures({ timeZone: "America/New_York" });
        const saturdays = await unavailabilityRow(
            { personId: lee.login.personId },
            { kind: "weekly", startDate: "2028-11-01", weekday: 6, startTime: "19:00", endTime: "21:00" },
        );
        const evening = await unavailabilityRow(
            { personId: lee.login.personId },
            { startDate: "2028-11-05", startTime: "20:00", endTime: "21:00" },
        );
        // Clocks go back on 2028-11-05: the Saturdays before and after both start at 19:00 local
        const before = await assign((await service("2028-11-04", "19:00", "20:00")).id, lee.login.personId);
        const after = await assign((await service("2028-11-11", "19:00", "20:00")).id, lee.login.personId);
        const lateAfter = await assign((await service("2028-11-11", "21:00", "22:00")).id, lee.login.personId);
        // 01:30 happens twice that night: the Service's time is pending, so any Unavailability on its date applies
        const repeated = await service("2028-11-05", "01:30", "03:00");
        expect(repeated.timeStatus).toBe("pending");
        const pending = await assign(repeated.id, lee.login.personId);
        const mark = (id: string) => [[{ kind: "unavailable", unavailabilityId: id }]];
        expect(conflictsOf(await getSchedule(leader, before))).toEqual(mark(saturdays.id));
        expect(conflictsOf(await getSchedule(leader, after))).toEqual(mark(saturdays.id));
        expect(conflictsOf(await getSchedule(leader, lateAfter))).toEqual([[]]);
        expect(conflictsOf(await getSchedule(leader, pending))).toEqual(mark(evening.id));
    });
});

describe("What receives the mark", () => {
    it("marks Draft, Pending and Confirmed Assignments, by the person's own or the Church's Unavailability, never a Declined one", async () => {
        const { church, context, lee, leader, service, assign } = await fixtures();
        const pat = await personWithoutLogin(church, { name: "Pat NoLogin" });
        const kim = await regularLogin({ name: "Kim Declines" });
        await linkLogin(kim.login, church);
        const own = await unavailabilityRow({ personId: lee.login.personId }, { startDate: "2028-11-15" });
        const recorded = await unavailabilityRow({ linkId: pat.link.id }, { startDate: "2028-11-15" });
        await unavailabilityRow({ personId: kim.login.personId }, { startDate: "2028-11-15" });
        const { id: serviceId } = await service("2028-11-15", "19:00", "20:00");
        const key = await assign(serviceId, lee.login.personId);
        await assign(serviceId, pat.person.id);
        await assign(serviceId, kim.login.personId);
        const mark = (id: string) => [{ kind: "unavailable", unavailabilityId: id }];
        expect(conflictsOf(await getSchedule(leader, key))).toEqual([mark(own.id), mark(recorded.id), expect.any(Array)]);

        const published = await publishSchedule(context, key);
        const [leeId, , kimId] = published.positions[0]!.assignments.map(({ id }) => id);
        await respondToAssignment(await resolveChurchContext(lee.actor, { id: church.id }), key, leeId!, { response: "confirm" });
        await respondToAssignment(await resolveChurchContext(kim.actor, { id: church.id }), key, kimId!, { response: "decline" });
        const read = await getSchedule(leader, key);
        expect(read.positions[0]!.assignments.map(({ status, conflicts }) => [status, conflicts])).toEqual([
            ["confirmed", mark(own.id)],
            ["pending", mark(recorded.id)],
            ["declined", []],
        ]);
    });

    it("applies nothing on an inactive Link, the person's own included", async () => {
        const { church, lee, leader, service, assign } = await fixtures();
        const pat = await personWithoutLogin(church, { name: "Pat NoLogin" });
        await unavailabilityRow({ personId: lee.login.personId }, { startDate: "2028-11-15" });
        await unavailabilityRow({ linkId: pat.link.id }, { startDate: "2028-11-15" });
        const { id: serviceId } = await service("2028-11-15", "19:00", "20:00");
        const key = await assign(serviceId, lee.login.personId);
        await assign(serviceId, pat.person.id);
        await Promise.all([deactivateLink(lee.link), deactivateLink(pat.link)]);
        expect(conflictsOf(await getSchedule(leader, key))).toEqual([[], []]);
    });

    it("shows no mark in a cancelled Service or one that has ended", async () => {
        const { context, lee, leader, service, assign } = await fixtures();
        await unavailabilityRow({ personId: lee.login.personId }, { startDate: "2028-11-15", endDate: "2028-11-16" });
        const cancelled = await service("2028-11-15", "19:00", "20:00");
        const cancelledKey = await assign(cancelled.id, lee.login.personId);
        await changeServiceStatus(context, cancelled.id, "cancel");
        const ended = await assign((await service("2028-11-16", "09:00", "10:00")).id, lee.login.personId);
        expect(conflictsOf(await getSchedule(leader, cancelledKey))).toEqual([[]]);
        expect(conflictsOf(await getSchedule(leader, ended))).toEqual([[expect.objectContaining({ kind: "unavailable" })]]);
        vi.setSystemTime(new Date("2028-11-16T13:00:01Z"));
        expect(conflictsOf(await getSchedule(leader, ended))).toEqual([[]]);
    });
});

describe("Who sees the mark", () => {
    it("shows it to the Schedule's managers and the Instance administrator, with an API key too, and to nobody else", async () => {
        const { church, context, lee, sam, leader, service, assign } = await fixtures();
        const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "green" });
        const mia = await regularLogin({ name: "Mia Music" });
        await linkLogin(mia.login, church);
        await nameMinistryLeader(context, music.id, { personId: mia.login.personId });
        const max = await regularLogin({ name: "Max Member" });
        await linkLogin(max.login, church);
        const own = await unavailabilityRow({ personId: lee.login.personId }, { startDate: "2028-11-15", reason: "Trip" });
        const key = await assign((await service("2028-11-15", "19:00", "20:00")).id, lee.login.personId);
        await publishSchedule(context, key);
        const as = async (actor: Parameters<typeof resolveChurchContext>[0]) =>
            conflictsOf(await getSchedule(await resolveChurchContext(actor, { id: church.id }), key));
        const marked = [[{ kind: "unavailable", unavailabilityId: own.id }]];
        expect(conflictsOf(await getSchedule(leader, key))).toEqual(marked);
        expect(conflictsOf(await getSchedule(context, key))).toEqual(marked);
        expect(await as(apiKeyActorFor(sam.login, ["read"]))).toEqual(marked);
        expect(await as((await instanceAdministrator()).actor)).toEqual(marked);
        expect(await as(mia.actor)).toEqual([undefined]);
        expect(await as(max.actor)).toEqual([undefined]);
        expect(await as(lee.actor)).toEqual([undefined]);
    });
});

describe("Candidates in the picker", () => {
    it("gives each person's state for the Service, available people first, then those serving, then by name", async () => {
        const { church, context, sound, lee, leader, service } = await fixtures();
        const login = async (name: string) => {
            const user = await regularLogin({ name });
            await linkLogin(user.login, church);
            return user;
        };
        const [ana, bob] = await Promise.all([login("Ana Available"), login("Bob Serving")]);
        const zoe = await personWithoutLogin(church, { name: "Zoe Recorded" });
        await addMinistryPerson(context, sound.id, { personId: bob.login.personId });
        await addMinistryPerson(context, sound.id, { personId: zoe.person.id });
        const own = await unavailabilityRow(
            { personId: lee.login.personId },
            { startDate: "2028-11-15", startTime: "19:00", endTime: "21:00" },
        );
        const recorded = await unavailabilityRow({ linkId: zoe.link.id }, { kind: "weekly", startDate: "2028-11-08", weekday: 3 });
        await unavailabilityRow({ personId: ana.login.personId }, { startDate: "2028-11-16" });
        const { id: serviceId } = await service("2028-11-15", "19:00", "20:00");
        const candidates = await listScheduleCandidates(leader, { serviceId, ministryId: sound.id }, scheduleCandidatesQuery.parse({}));
        const named = candidates.data.filter(({ name }) => ["Ana Available", "Bob Serving", "Lee Login", "Zoe Recorded"].includes(name));
        expect(named.map(({ name, serving, state, conflicts }) => ({ name, serving, state, conflicts }))).toEqual([
            { name: "Bob Serving", serving: true, state: "available", conflicts: [] },
            { name: "Ana Available", serving: false, state: "available", conflicts: [] },
            {
                name: "Zoe Recorded",
                serving: true,
                state: "unavailable",
                conflicts: [{ kind: "unavailable", unavailabilityId: recorded.id }],
            },
            { name: "Lee Login", serving: false, state: "unavailable", conflicts: [{ kind: "unavailable", unavailabilityId: own.id }] },
        ]);
        // Unavailable people come after every available one, across pages too
        const states = candidates.data.map(({ state }) => state);
        expect(states.indexOf("unavailable")).toBe(states.length - 2);
    });
});

describe("Double bookings", () => {
    it("marks two Assignments of one person in the same Service, each pointing at the other, naming only Ministry and Service", async () => {
        const { context, sound, lee, leader } = await fixtures();
        const mixer = await createPosition(context, sound.id, { name: "Mixer", defaultCoverage: 1 });
        const lights = await createPosition(context, sound.id, { name: "Lights", defaultCoverage: 1 });
        const service = await createService(context, {
            name: "Sabbath worship",
            localDate: "2028-11-18",
            startTime: "09:00",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: mixer.id }, { positionId: lights.id }] }],
        });
        const key = { serviceId: service.id, ministryId: sound.id };
        await addAssignment(context, key, { personId: lee.login.personId, positionId: mixer.id });
        const schedule = await addAssignment(context, key, { personId: lee.login.personId, positionId: lights.id });
        const [onMixer, onLights] = schedule.positions.map(({ assignments }) => assignments[0]!);
        const other = (assignmentId: string) => ({
            kind: "assigned",
            assignmentId,
            ministryId: sound.id,
            ministryName: "Sound",
            serviceId: service.id,
            serviceName: "Sabbath worship",
        });
        expect(onMixer!.conflicts).toEqual([other(onLights!.id)]);
        expect(onLights!.conflicts).toEqual([other(onMixer!.id)]);
        expect((await getSchedule(leader, key)).positions.map(({ assignments }) => assignments[0]!.conflicts)).toEqual([
            [other(onLights!.id)],
            [other(onMixer!.id)],
        ]);
    });

    it("marks overlapping Services across Ministries, not back-to-back ones, another Ministry's Draft included", async () => {
        const { church, context, sound, lee, leader } = await fixtures();
        const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "green" });
        const mia = await regularLogin({ name: "Mia Music" });
        await linkLogin(mia.login, church);
        await nameMinistryLeader(context, music.id, { personId: mia.login.personId });
        const musicLeader = await resolveChurchContext(mia.actor, { id: church.id });
        const plan = (ministryId: string) => ({ ministryId, positions: [{ positionId: implicitPositionId(ministryId) }] });
        const at = (name: string, startTime: string, endTime: string, ministryId: string) =>
            createService(context, {
                name,
                localDate: "2028-11-18",
                startTime,
                endTime,
                endsNextDay: false,
                ministries: [plan(ministryId)],
            });
        const [early, next, overlapping] = await Promise.all([
            at("Early", "09:00", "10:00", sound.id),
            at("Next", "10:00", "11:00", sound.id),
            at("Choir", "09:30", "10:30", music.id),
        ]);
        const assign = async (serviceId: string, ministryId: string) =>
            (
                await addAssignment(
                    context,
                    { serviceId, ministryId },
                    { personId: lee.login.personId, positionId: implicitPositionId(ministryId) },
                )
            ).positions[0]!.assignments[0]!;
        const onEarly = await assign(early.id, sound.id);
        const onNext = await assign(next.id, sound.id);
        const onChoir = await assign(overlapping.id, music.id);
        const pointing = (assignment: { id: string }, ministry: { id: string; name: string }, service: { id: string; name: string }) => ({
            kind: "assigned",
            assignmentId: assignment.id,
            ministryId: ministry.id,
            ministryName: ministry.name,
            serviceId: service.id,
            serviceName: service.name,
        });
        // Sound's leader sees Music's Draft by its Ministry and Service only; Early and Next touch at 10:00 and don't overlap
        const read = async (reader: typeof leader, serviceId: string, ministryId: string) =>
            (await getSchedule(reader, { serviceId, ministryId })).positions[0]!.assignments[0]!.conflicts;
        expect(await read(leader, early.id, sound.id)).toEqual([pointing(onChoir, music, overlapping)]);
        expect(await read(leader, next.id, sound.id)).toEqual([pointing(onChoir, music, overlapping)]);
        expect(await read(musicLeader, overlapping.id, music.id)).toEqual([pointing(onEarly, sound, early), pointing(onNext, sound, next)]);
        // Music's leader reading Sound's Schedule (once published) sees no mark at all
        await publishSchedule(context, { serviceId: early.id, ministryId: sound.id });
        expect(await read(musicLeader, early.id, sound.id)).toBeUndefined();
    });

    it("marks both sides when a Service ending after midnight overlaps one on the next day, in the picker too", async () => {
        const { lee, leader, service, assign } = await fixtures();
        const night = await service("2028-11-18", "22:00", "01:00", true);
        const dawn = await service("2028-11-19", "00:00", "02:00");
        const nightKey = await assign(night.id, lee.login.personId);
        const dawnKey = await assign(dawn.id, lee.login.personId);
        const pointsAt = (serviceId: string) => [expect.objectContaining({ kind: "assigned", serviceId })];
        expect(conflictsOf(await getSchedule(leader, nightKey))).toEqual([pointsAt(dawn.id)]);
        expect(conflictsOf(await getSchedule(leader, dawnKey))).toEqual([pointsAt(night.id)]);
        const candidates = await listScheduleCandidates(leader, nightKey, scheduleCandidatesQuery.parse({}));
        expect(candidates.data.find(({ personId }) => personId === lee.login.personId)).toMatchObject({
            state: "assigned",
            // Lee's own place in this Service shows too: one more there would be a double booking
            conflicts: expect.arrayContaining(pointsAt(dawn.id)),
        });
    });

    it("raises nothing from Declined Assignments, cancelled or ended Services, or another Church, and shows both kinds together", async () => {
        const { church, context, sound, lee, leader, service } = await fixtures();
        const plan = [{ ministryId: sound.id, positions: [{ positionId: implicitPositionId(sound.id) }] }];
        const create = (name: string, localDate: string, startTime: string, endTime: string) =>
            createService(context, { name, localDate, startTime, endTime, endsNextDay: false, ministries: plan });
        const positionId = implicitPositionId(sound.id);
        const assign = async (serviceId: string) =>
            (await addAssignment(context, { serviceId, ministryId: sound.id }, { personId: lee.login.personId, positionId })).positions[0]!
                .assignments[0]!;
        const main = await service("2028-11-18", "09:00", "11:00");
        const onMain = await assign(main.id);
        // Declined
        const declinedService = await create("Declined", "2028-11-18", "10:00", "12:00");
        await assign(declinedService.id);
        await publishSchedule(context, { serviceId: declinedService.id, ministryId: sound.id });
        const leeContext = await resolveChurchContext(lee.actor, { id: church.id });
        const declinedSchedule = await getSchedule(leeContext, { serviceId: declinedService.id, ministryId: sound.id });
        await respondToAssignment(
            leeContext,
            { serviceId: declinedService.id, ministryId: sound.id },
            declinedSchedule.positions[0]!.assignments[0]!.id,
            {
                response: "decline",
            },
        );
        // Cancelled
        const cancelled = await create("Cancelled", "2028-11-18", "10:00", "12:00");
        await assign(cancelled.id);
        await changeServiceStatus(context, cancelled.id, "cancel");
        // Another Church: Lee's Assignment there is on another Link
        const { church: other, context: otherAdmin } = await administeredChurch();
        await linkLogin(lee.login, other);
        const otherMinistry = await createMinistry(otherAdmin, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
        const elsewhere = await createService(otherAdmin, {
            name: "Elsewhere",
            localDate: "2028-11-18",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: otherMinistry.id, positions: [{ positionId: implicitPositionId(otherMinistry.id) }] }],
        });
        await addAssignment(
            otherAdmin,
            { serviceId: elsewhere.id, ministryId: otherMinistry.id },
            {
                personId: lee.login.personId,
                positionId: implicitPositionId(otherMinistry.id),
            },
        );
        const key = { serviceId: main.id, ministryId: sound.id };
        expect((await getSchedule(leader, key)).positions[0]!.assignments[0]!.conflicts).toEqual([]);

        // Unavailable and assigned at once: both kinds, the Unavailability first
        const away = await unavailabilityRow({ personId: lee.login.personId }, { startDate: "2028-11-18" });
        const overlapping = await create("Overlapping", "2028-11-18", "10:30", "11:30");
        const onOverlapping = await assign(overlapping.id);
        expect((await getSchedule(leader, key)).positions[0]!.assignments[0]!.conflicts).toEqual([
            { kind: "unavailable", unavailabilityId: away.id },
            expect.objectContaining({ kind: "assigned", assignmentId: onOverlapping.id, serviceId: overlapping.id }),
        ]);

        // Rescheduling moves the marks silently: nobody is told
        const emailsBefore = (await queuedEmails()).length;
        await updateService(context, overlapping.id, { startTime: "11:00", endTime: "12:00" });
        expect((await getSchedule(leader, key)).positions[0]!.assignments[0]!.conflicts).toEqual([
            { kind: "unavailable", unavailabilityId: away.id },
        ]);
        expect(await queuedEmails()).toHaveLength(emailsBefore);
        // An earlier Service that has ended raises nothing on one still going on
        const before = await create("Before", "2028-11-18", "08:00", "09:30");
        await assign(before.id);
        expect((await getSchedule(leader, key)).positions[0]!.assignments[0]!.conflicts).toHaveLength(2);
        vi.setSystemTime(new Date("2028-11-18T12:45:00Z"));
        expect((await getSchedule(leader, key)).positions[0]!.assignments[0]!.conflicts).toEqual([
            { kind: "unavailable", unavailabilityId: away.id },
        ]);
        expect(onMain.conflicts).toEqual([]);
    });
});

describe("Assigned candidates", () => {
    it("gives the assigned state with the other Ministry and Service, both kinds when both apply, after everyone available", async () => {
        const { church, context, sound, lee, leader, service } = await fixtures();
        const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "green" });
        const kai = await regularLogin({ name: "Kai Both" });
        await linkLogin(kai.login, church);
        const choir = await createService(context, {
            name: "Choir",
            localDate: "2028-11-15",
            startTime: "19:30",
            endTime: "20:30",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId: implicitPositionId(music.id) }] }],
        });
        const choirKey = { serviceId: choir.id, ministryId: music.id };
        const positionId = implicitPositionId(music.id);
        await addAssignment(context, choirKey, { personId: lee.login.personId, positionId });
        const choirSchedule = await addAssignment(context, choirKey, { personId: kai.login.personId, positionId });
        const [onLee, onKai] = choirSchedule.positions[0]!.assignments;
        const away = await unavailabilityRow({ personId: kai.login.personId }, { startDate: "2028-11-15" });
        const { id: serviceId } = await service("2028-11-15", "19:00", "20:00");
        const assigned = (assignmentId: string) => ({
            kind: "assigned",
            assignmentId,
            ministryId: music.id,
            ministryName: "Music",
            serviceId: choir.id,
            serviceName: "Choir",
        });
        const candidates = await listScheduleCandidates(leader, { serviceId, ministryId: sound.id }, scheduleCandidatesQuery.parse({}));
        const byName = new Map(candidates.data.map((candidate) => [candidate.name, candidate]));
        expect(byName.get("Lee Login")).toMatchObject({ state: "assigned", conflicts: [assigned(onLee!.id)] });
        expect(byName.get("Kai Both")).toMatchObject({
            state: "unavailable",
            conflicts: [{ kind: "unavailable", unavailabilityId: away.id }, assigned(onKai!.id)],
        });
        expect(
            candidates.data
                .slice(-2)
                .map(({ name }) => name)
                .sort(),
        ).toEqual(["Kai Both", "Lee Login"]);
    });
});

describe("Publish previews", () => {
    it("lists each ready Schedule's Conflicts without blocking its publication", async () => {
        const { context, sound, lee, leader, service, assign } = await fixtures();
        const away = await unavailabilityRow({ personId: lee.login.personId }, { startDate: "2028-11-15" });
        const { id: serviceId } = await service("2028-11-15", "19:00", "20:00");
        const key = await assign(serviceId, lee.login.personId);
        const quiet = await assign((await service("2028-11-16", "19:00", "20:00")).id, lee.login.personId);
        const unavailable = { kind: "unavailable", unavailabilityId: away.id };

        // The one-Schedule preview is the Schedule itself: still publishable, with its Conflicts listed
        const draft = await getSchedule(leader, key);
        const assignmentId = draft.positions[0]!.assignments[0]!.id;
        const inConflict = {
            assignmentId,
            positionId: implicitPositionId(sound.id),
            positionName: null,
            person: expect.objectContaining({ personId: lee.login.personId, name: "Lee Login" }),
            conflicts: [unavailable],
        };
        expect(draft).toMatchObject({ canPublish: true, publishBlockers: [], conflicts: [inConflict] });
        expect((await getSchedule(leader, quiet)).conflicts).toEqual([]);

        const preview = await previewMonthlyPublication(leader, { month: "2028-11", ministryId: sound.id });
        expect(preview.blocked).toEqual([]);
        expect(preview.ready.map(({ serviceId, conflicts }) => ({ serviceId, conflicts }))).toEqual([
            { serviceId, conflicts: [inConflict] },
            { serviceId: quiet.serviceId, conflicts: [] },
        ]);
        const published = await publishMonthSchedules(context, {
            month: "2028-11",
            ministryId: sound.id,
            selection: preview.ready.map(({ scheduleId, fingerprint }) => ({ scheduleId, fingerprint })),
        });
        expect(published.published).toHaveLength(2);
    });
});

describe("The month view", () => {
    it("counts each Service's Conflicts per Ministry for that Ministry's managers only", async () => {
        const { church, context, sound, lee, leader, service } = await fixtures();
        const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "green" });
        const max = await regularLogin({ name: "Max Member" });
        await linkLogin(max.login, church);
        await unavailabilityRow({ personId: lee.login.personId }, { startDate: "2028-11-15" });
        const both = await createService(context, {
            name: "Both",
            localDate: "2028-11-15",
            startTime: "19:00",
            endTime: "20:00",
            endsNextDay: false,
            ministries: [sound, music].map(({ id }) => ({ ministryId: id, positions: [{ positionId: implicitPositionId(id) }] })),
        });
        for (const ministry of [sound, music]) {
            const key = { serviceId: both.id, ministryId: ministry.id };
            await addAssignment(context, key, { personId: lee.login.personId, positionId: implicitPositionId(ministry.id) });
        }
        await publishSchedule(context, { serviceId: both.id, ministryId: music.id });
        await service("2028-11-16", "19:00", "20:00");
        const counts = async (reader: typeof leader) =>
            (await listSchedules(reader, listSchedulesQuery.parse({ month: "2028-11" }))).data.map(({ service, ministries }) => [
                service.name,
                ministries.map(({ name, conflictCount }) => [name, conflictCount]),
            ]);
        // Unavailable then, and also serving in the other Ministry: two Conflicts on each Schedule
        expect(await counts(context)).toEqual([
            [
                "Both",
                [
                    ["Music", 2],
                    ["Sound", 2],
                ],
            ],
            ["Service 2028-11-16 19:00", [["Sound", 0]]],
        ]);
        expect(await counts(leader)).toEqual([
            [
                "Both",
                [
                    ["Music", undefined],
                    ["Sound", 2],
                ],
            ],
            ["Service 2028-11-16 19:00", [["Sound", 0]]],
        ]);
        const member = await resolveChurchContext(max.actor, { id: church.id });
        expect(await counts(member)).toEqual([["Both", [["Music", undefined]]]]);
        const instance = await resolveChurchContext((await instanceAdministrator()).actor, { id: church.id });
        expect((await counts(instance)).flatMap(([, ministries]) => (ministries as unknown[][]).map(([, count]) => count))).toEqual([
            undefined,
            undefined,
            undefined,
        ]);
    });
});

describe("My own Conflicts", () => {
    it("shows the person their Unavailability and their other published Assignments, never another Ministry's Draft", async () => {
        const { church, context, sound, lee, service } = await fixtures();
        const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "green" });
        const welcome = await createMinistry(context, { name: "Welcome", description: null, icon: "users", color: "blue" });
        const away = await unavailabilityRow(
            { personId: lee.login.personId },
            { startDate: "2028-11-15", startTime: "19:00", endTime: "19:30" },
        );
        const recorded = await unavailabilityRow(
            { linkId: lee.link.id },
            { startDate: "2028-11-15", startTime: "19:15", endTime: "19:45" },
        );
        const at = (name: string, ministryId: string) =>
            createService(context, {
                name,
                localDate: "2028-11-15",
                startTime: "19:00",
                endTime: "20:00",
                endsNextDay: false,
                ministries: [{ ministryId, positions: [{ positionId: implicitPositionId(ministryId) }] }],
            });
        const worship = await service("2028-11-15", "19:00", "20:00");
        const [choir, door] = await Promise.all([at("Choir", music.id), at("Door", welcome.id)]);
        const assign = (serviceId: string, ministryId: string) =>
            addAssignment(context, { serviceId, ministryId }, { personId: lee.login.personId, positionId: implicitPositionId(ministryId) });
        await assign(worship.id, sound.id);
        await assign(choir.id, music.id);
        await assign(door.id, welcome.id);
        // Sound and Music are published; Welcome's stays a Draft, which Lee never sees
        await publishSchedule(context, { serviceId: worship.id, ministryId: sound.id });
        const choirSchedule = await publishSchedule(context, { serviceId: choir.id, ministryId: music.id });
        const leeContext = await resolveChurchContext(lee.actor, { id: church.id });
        const mine = await listMyAssignments(leeContext, myAssignmentsQuery.parse({}));
        const onWorship = mine.data.find(({ service: { id } }) => id === worship.id)!;
        expect(onWorship.conflicts).toEqual([
            { kind: "unavailable", unavailabilityId: away.id },
            { kind: "unavailable", unavailabilityId: recorded.id },
            {
                kind: "assigned",
                assignmentId: choirSchedule.positions[0]!.assignments[0]!.id,
                ministryId: music.id,
                ministryName: "Music",
                serviceId: choir.id,
                serviceName: "Choir",
            },
        ]);
        // Declining clears the person's own mark on it
        await respondToAssignment(leeContext, { serviceId: worship.id, ministryId: sound.id }, onWorship.id, { response: "decline" });
        const after = await listMyAssignments(leeContext, myAssignmentsQuery.parse({}));
        expect(after.data.find(({ id }) => id === onWorship.id)!.conflicts).toEqual([]);
        expect(after.data.find(({ service: { id } }) => id === choir.id)!.conflicts).toEqual([
            { kind: "unavailable", unavailabilityId: away.id },
            { kind: "unavailable", unavailabilityId: recorded.id },
        ]);
    });
});
