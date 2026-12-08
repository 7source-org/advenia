import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPerson, createMinistry } from "@/features/ministries/service";
import { giveOwnConsent, publishNotice } from "@/features/privacy/service";
import { implicitPositionId } from "@/features/services/plan";
import { changeServiceStatus, createService } from "@/features/services/service";
import { db } from "@/lib/db";
import { administeredChurch, linkLogin, regularLogin } from "@test/db/factories";
import { myAssignmentsQuery } from "./schemas";
import { addAssignment, listMyAssignments, publishSchedule, respondToAssignment } from "./service";

async function setupFixture(timeZone = "America/Sao_Paulo") {
    const { church, context } = await administeredChurch({ timeZone, defaultLanguage: "en" });
    await db.church.update({
        where: { id: church.id },
        data: { dataProtectionContactName: "Privacy", dataProtectionContactEmail: "privacy@example.com" },
    });
    const adminCtx = await resolveChurchContext(context.actor, { id: church.id });
    await publishNotice(adminCtx, {});
    const music = await createMinistry(adminCtx, { name: "Music", icon: "music", color: "violet", description: null });
    const pos = implicitPositionId(music.id);
    const member = await regularLogin({ name: "Member" });
    await linkLogin(member.login, church);
    await giveOwnConsent(member.actor, church.id, { version: 1, language: "en" });
    await addMinistryPerson(adminCtx, music.id, { personId: member.login.personId });
    const memberCtx = await resolveChurchContext(member.actor, { id: church.id });
    return { church, adminCtx, music, pos, member, memberCtx };
}

describe("listMyAssignments — urgencyBadge and Ministry appearance", () => {
    afterEach(() => vi.useRealTimers());

    it("computes urgencyBadge in service.timeZone across daysUntil -1..3, cross-midnight in-progress, timePending, Declined and cancelled", async () => {
        // America/Sao_Paulo is UTC-3: 2028-06-06T01:30:00Z is still 2028-06-05 22:30 in Sao Paulo!
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { adminCtx, music, pos, member, memberCtx } = await setupFixture("America/Sao_Paulo");

        const scheduleOn = async (name: string, localDate: string, startTime: string, endTime: string, endsNextDay = false) => {
            const service = await createService(adminCtx, {
                name,
                localDate,
                startTime,
                endTime,
                endsNextDay,
                ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
            });
            const key = { serviceId: service.id, ministryId: music.id };
            await addAssignment(adminCtx, key, { personId: member.login.personId, positionId: pos });
            const published = await publishSchedule(adminCtx, key);
            return { service, key, published, assignmentId: published.positions[0]!.assignments[0]!.id };
        };

        // Cross-midnight Service starting 2028-06-04 23:00 (-03:00 = 2028-06-05T02:00Z) ending 2028-06-05 01:00 (-03:00 = 2028-06-05T04:00Z)
        await scheduleOn("Overnight", "2028-06-04", "23:00", "01:00", true);
        // Same local day as 2028-06-05
        await scheduleOn("Today Pending", "2028-06-05", "19:00", "20:00");
        const day0Confirmed = await scheduleOn("Today Confirmed", "2028-06-05", "20:30", "21:30");
        const day0Declined = await scheduleOn("Today Declined", "2028-06-05", "21:45", "22:15");
        const day0Cancelled = await scheduleOn("Today Cancelled", "2028-06-05", "22:30", "23:30");
        // Tomorrow in Sao Paulo (2028-06-06), even though at 2028-06-06T01:30Z UTC date is already 2028-06-06!
        await scheduleOn("Tomorrow", "2028-06-06", "09:00", "10:00");
        await scheduleOn("In Two Days", "2028-06-07", "09:00", "10:00");
        await scheduleOn("In Three Days", "2028-06-08", "09:00", "10:00");

        await respondToAssignment(memberCtx, day0Confirmed.key, day0Confirmed.assignmentId, {
            response: "confirm",
            publishedAt: day0Confirmed.published.publishedAt!.toISOString(),
        });
        await respondToAssignment(memberCtx, day0Declined.key, day0Declined.assignmentId, {
            response: "decline",
            publishedAt: day0Declined.published.publishedAt!.toISOString(),
        });
        await changeServiceStatus(adminCtx, day0Cancelled.service.id, "cancel");

        // 1. Check cross-midnight in-progress: 2028-06-05 00:30 Sao Paulo (= 2028-06-05T03:30:00Z)
        // daysUntil for Overnight (2028-06-04) is -1, yet startsAt <= now < endsAt -> urgencyBadge: "today"
        vi.setSystemTime(new Date("2028-06-05T03:30:00Z"));
        const duringOvernight = await listMyAssignments(memberCtx, myAssignmentsQuery.parse({ pageSize: 20 }));
        const byName = (list: typeof duringOvernight, name: string) => list.data.find((a) => a.service.name === name);

        expect(byName(duringOvernight, "Overnight")).toMatchObject({
            urgencyBadge: "today",
            ministry: { ministryId: music.id, name: "Music", icon: "music", color: "violet" },
        });
        expect(byName(duringOvernight, "Today Pending")?.urgencyBadge).toBe("today");
        expect(byName(duringOvernight, "Today Confirmed")?.urgencyBadge).toBe("today");
        expect(byName(duringOvernight, "Today Declined")?.urgencyBadge).toBeNull();
        expect(byName(duringOvernight, "Today Cancelled")?.urgencyBadge).toBeNull();
        expect(byName(duringOvernight, "Tomorrow")?.urgencyBadge).toBe("tomorrow");
        expect(byName(duringOvernight, "In Two Days")?.urgencyBadge).toBe("inTwoDays");
        expect(byName(duringOvernight, "In Three Days")?.urgencyBadge).toBeNull();

        // 2. Time zone differs from UTC: 2028-06-06T01:30:00Z is 2028-06-05 22:30 in Sao Paulo
        // Tomorrow (2028-06-06) must still be "tomorrow", NOT "today"!
        vi.setSystemTime(new Date("2028-06-06T01:30:00Z"));
        const lateEvening = await listMyAssignments(memberCtx, myAssignmentsQuery.parse({ pageSize: 20 }));
        expect(byName(lateEvening, "Tomorrow")?.urgencyBadge).toBe("tomorrow");
        expect(byName(lateEvening, "In Two Days")?.urgencyBadge).toBe("inTwoDays");
        expect(byName(lateEvening, "In Three Days")?.urgencyBadge).toBeNull();
    });

    it("computes urgencyBadge on timePending Services when daysUntil is 0..2 and null when daysUntil < 0", async () => {
        // America/New_York: 2027-03-14 02:15 is skipped (DST spring-forward -> timeStatus pending)
        vi.setSystemTime(new Date("2027-03-10T12:00:00Z"));
        const { church, adminCtx, music, pos, member, memberCtx } = await setupFixture("America/New_York");
        const link = await db.link.findFirstOrThrow({
            where: { churchId: church.id, personId: member.login.personId },
            select: { id: true },
        });
        // Cross-midnight DST spring-forward: 2027-03-14 02:15 is skipped (startsAt: null -> timePending),
        // while endsNextDay 01:00 resolves to 2027-03-15 01:00 EDT (2027-03-15T05:00:00Z), keeping it listed on 2027-03-15 00:30 EDT
        const pendingTime = await createService(adminCtx, {
            name: "DST Skipped",
            localDate: "2027-03-14",
            startTime: "02:15",
            endTime: "01:00",
            endsNextDay: true,
            ministries: [{ ministryId: music.id, positions: [{ positionId: pos }] }],
        });
        await db.schedule.create({
            data: {
                serviceId: pendingTime.id,
                ministryId: music.id,
                status: "published",
                publishedAt: new Date("2027-03-10T12:00:00Z"),
                publishedPositions: [],
                assignments: { create: { linkId: link.id, positionId: pos, status: "pending" } },
            },
        });

        // 2027-03-12 12:00 EST (-05:00 = 17:00Z): daysUntil === 2
        vi.setSystemTime(new Date("2027-03-12T17:00:00Z"));
        expect((await listMyAssignments(memberCtx, myAssignmentsQuery.parse({}))).data[0]?.urgencyBadge).toBe("inTwoDays");

        // 2027-03-14 12:00 EDT (-04:00 = 16:00Z): daysUntil === 0
        vi.setSystemTime(new Date("2027-03-14T16:00:00Z"));
        expect((await listMyAssignments(memberCtx, myAssignmentsQuery.parse({}))).data[0]?.urgencyBadge).toBe("today");

        // 2027-03-15 00:30 EDT (-04:00 = 04:30Z): still listed (endsAt 05:00Z > now), daysUntil === -1, startsAt is null -> null
        vi.setSystemTime(new Date("2027-03-15T04:30:00Z"));
        expect((await listMyAssignments(memberCtx, myAssignmentsQuery.parse({}))).data[0]?.urgencyBadge).toBeNull();
    });
});
