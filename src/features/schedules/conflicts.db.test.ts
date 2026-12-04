import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { changeServiceStatus, createService } from "@/features/services/service";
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
import { scheduleCandidatesQuery } from "./schemas";
import { addAssignment, getSchedule, listScheduleCandidates, publishSchedule, respondToAssignment } from "./service";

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
