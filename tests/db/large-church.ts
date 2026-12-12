import { randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import type { AssignmentStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { administeredChurch, ministryRow } from "./factories";

const MINISTRIES = ["Music", "Sound", "Reception", "Deacons", "Youth", "Children"];
const POSITIONS = ["Leader", "Operator", "Assistant", "Support"];
const PEOPLE = 300;
/** Places of each Position at each Service, and who answered what: mostly Confirmed, some silent, some Declined */
const TARGET = 3;
const ANSWERS: AssignmentStatus[] = ["confirmed", "confirmed", "declined", "confirmed", "pending"];
/** ISO weekdays of the week's Services */
const WEEK = [
    { weekday: 3, name: "Wednesday worship", startTime: "19:30", endTime: "20:30" },
    { weekday: 6, name: "Sabbath worship", startTime: "09:00", endTime: "12:00" },
    { weekday: 7, name: "Sunday worship", startTime: "18:00", endTime: "19:30" },
];
const TIME_ZONE = "America/Sao_Paulo";

/** The n-th of a list, going round. */
const pick = <T>(list: readonly T[], index: number): T => list[index % list.length]!;

/**
 * A large, realistic Church over a calendar year, for performance tests: three Services a week, each with a Published
 * Schedule in six Ministries of four Positions with three places, 300 people (some Guests, some with an inactive Link)
 * each serving in one or two Ministries, and a Swap or Handover request for one Assignment in ten. Rows go straight to
 * the database in bulk; `counts` says how many there are.
 */
export async function largeChurch(year: number) {
    const { church, context } = await administeredChurch({ timeZone: TIME_ZONE });

    const ministries = await Promise.all(
        MINISTRIES.map(async (name) => {
            const ministry = await ministryRow(church, name);
            const positions = POSITIONS.map((position) => ({
                id: randomUUID(),
                ministryId: ministry.id,
                name: position,
                nameKey: position.toLowerCase(),
                defaultCoverage: TARGET,
            }));
            await db.position.createMany({ data: positions });
            return { id: ministry.id, positions };
        }),
    );

    const people = Array.from({ length: PEOPLE }, (_, index) => ({ id: randomUUID(), name: `Maria Conceição dos Santos ${index + 1}` }));
    await db.person.createMany({ data: people });
    const links = people.map((person, index) => {
        const active = index % 25 !== 0;
        return {
            id: randomUUID(),
            personId: person.id,
            churchId: church.id,
            guest: index % 20 === 1,
            active,
            ...(!active && { deactivatedAt: new Date(), deactivationCause: "administrator" }),
        };
    });
    await db.link.createMany({ data: links });
    // Each person serves in one Ministry, every third in a second one too
    const serving = links.flatMap(({ id }, index) => [
        { ministryId: pick(ministries, index).id, linkId: id },
        ...(index % 3 === 0 ? [{ ministryId: pick(ministries, index + 1).id, linkId: id }] : []),
    ]);
    await db.ministryPerson.createMany({ data: serving });

    const services: Prisma.ServiceCreateManyInput[] = [];
    const schedules: Prisma.ScheduleCreateManyInput[] = [];
    const assignments: (Prisma.AssignmentCreateManyInput & { id: string; linkId: string; ministryId: string })[] = [];
    const end = Temporal.PlainDate.from({ year, month: 12, day: 31 });
    for (
        let date = Temporal.PlainDate.from({ year, month: 1, day: 1 });
        Temporal.PlainDate.compare(date, end) <= 0;
        date = date.add({ days: 1 })
    ) {
        const pattern = WEEK.find(({ weekday }) => weekday === date.dayOfWeek);
        if (!pattern) continue;
        const { name, startTime, endTime } = pattern;
        const instant = (time: string) =>
            new Date(date.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: Temporal.PlainTime.from(time) }).epochMilliseconds);
        const serviceId = randomUUID();
        services.push({
            id: serviceId,
            churchId: church.id,
            ...{ name, localDate: date.toString(), startTime, endTime, endsNextDay: false, timeZone: TIME_ZONE },
            ...{ startsAt: instant(startTime), endsAt: instant(endTime) },
            // One Service in forty cancelled
            cancelledAt: services.length % 40 === 39 ? new Date() : null,
        });
        for (const { id: ministryId, positions } of ministries) {
            const scheduleId = randomUUID();
            schedules.push({
                id: scheduleId,
                serviceId,
                ministryId,
                status: "published",
                publishedAt: new Date(),
                publishedPositions: positions.map((position) => ({ positionId: position.id, name: position.name, target: TARGET })),
            });
            const team = serving.filter((mark) => mark.ministryId === ministryId);
            for (const position of positions) {
                for (let place = 0; place < TARGET; place += 1) {
                    const index = assignments.length;
                    assignments.push({
                        id: randomUUID(),
                        scheduleId,
                        positionId: position.id,
                        linkId: pick(team, index).linkId,
                        status: pick(ANSWERS, index),
                        ministryId,
                    });
                }
            }
        }
    }
    await db.service.createMany({ data: services });
    await db.schedule.createMany({ data: schedules });

    // One Assignment in ten was asked to be traded with whoever holds the same place at the next Service: a Handover to
    // them, or a Swap for theirs. An accepted one deletes what was traded and gives each person a new Assignment, Confirmed
    const traded = new Set<string>();
    const results: Prisma.AssignmentCreateManyInput[] = [];
    const take = ({ scheduleId, positionId }: { scheduleId: string; positionId: string }, linkId: string) => {
        const id = randomUUID();
        results.push({ id, scheduleId, positionId, linkId, status: "confirmed" });
        return id;
    };
    const swaps = assignments.flatMap((assignment, index): Prisma.SwapRequestCreateManyInput[] => {
        const other = assignments[index + MINISTRIES.length * POSITIONS.length * TARGET];
        if (index % 10 !== 0 || !other) return [];
        const isSwap = index % 20 === 0;
        const status = pick(["accepted", "refused", "withdrawn", "void", "pending"] as const, Math.floor(index / 20));
        const accepted = status === "accepted";
        if (accepted) {
            traded.add(assignment.id);
            if (isSwap) traded.add(other.id);
        }
        return [
            {
                churchId: church.id,
                ministryId: assignment.ministryId,
                kind: isSwap ? "swap" : "handover",
                status,
                voidReason: status === "void" ? "serviceRescheduled" : null,
                requesterLinkId: assignment.linkId,
                recipientLinkId: other.linkId,
                requesterAssignmentId: assignment.id,
                targetAssignmentId: isSwap ? other.id : null,
                resultRecipientAssignmentId: accepted ? take(assignment, other.linkId) : null,
                resultRequesterAssignmentId: accepted && isSwap ? take(other, assignment.linkId) : null,
                reason: "Viagem em família marcada para a mesma data",
                // Spread over the year
                createdAt: new Date(Date.UTC(year, 0, 2) + (index / assignments.length) * 360 * 86_400_000),
                resolvedAt: status === "pending" ? null : new Date(Date.UTC(year, 11, 30)),
            },
        ];
    });
    await db.assignment.createMany({
        data: assignments.map(({ ministryId: _, ...assignment }) => ({
            ...assignment,
            deletedAt: traded.has(assignment.id) ? new Date() : null,
        })),
    });
    await db.assignment.createMany({ data: results });
    await db.swapRequest.createMany({ data: swaps });

    return {
        church,
        context,
        counts: {
            services: services.length,
            people: people.length,
            schedules: schedules.length,
            assignments: assignments.length,
            swaps: swaps.length,
        },
    };
}
