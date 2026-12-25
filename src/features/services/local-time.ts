import { Temporal } from "@js-temporal/polyfill";
import { ApiError } from "@/lib/api/errors";
import type { CreateServiceInput, ServiceTimeChoice } from "./schemas";

type LocalHour = {
    date: Temporal.PlainDate;
    time: string;
    instant: Date | null;
    offsets: string[];
};

export function serviceDates({ localDate, endsNextDay }: Pick<CreateServiceInput, "localDate" | "endsNextDay">) {
    const start = Temporal.PlainDate.from(localDate);
    return { start, end: endsNextDay ? start.add({ days: 1 }) : start };
}

/** Compare the two interpretations and round-trip the civil time to distinguish a gap from a repeated hour. */
export function localHour(date: Temporal.PlainDate, time: string, zone: string): LocalHour {
    const local = date.toPlainDateTime(time);
    const earlier = local.toZonedDateTime(zone, { disambiguation: "earlier" });
    const later = local.toZonedDateTime(zone, { disambiguation: "later" });
    if (earlier.epochMilliseconds === later.epochMilliseconds) {
        return { date, time, instant: new Date(earlier.epochMilliseconds), offsets: [] };
    }
    return {
        date,
        time,
        instant: null,
        offsets: earlier.toPlainDateTime().equals(local) ? [earlier.offset, later.offset] : [],
    };
}

export function serviceInstants(start: LocalHour, end: LocalHour, timeZone: string) {
    const endTimeOutOfOrder = Boolean(start.instant && end.instant && start.instant >= end.instant);
    return {
        startsAt: start.instant,
        endsAt: endTimeOutOfOrder ? null : end.instant,
        startOffsets: start.offsets,
        endOffsets: end.offsets,
        startReviewUntil: start.instant
            ? null
            : serviceStart({
                  localDate: start.date.toString(),
                  startTime: start.time,
                  timeZone,
                  startsAt: null,
                  startOffsets: start.offsets,
              }),
        endTimeOutOfOrder,
    };
}

export type ServiceInstants = ReturnType<typeof serviceInstants>;

export function instantAtOffset({ date, time }: LocalHour, offset: string): Date {
    return new Date(Temporal.Instant.from(`${date}T${time}${offset}`).epochMilliseconds);
}

export function chosenLocalHour(hour: LocalHour, choice: ServiceTimeChoice | null | undefined, zone: string): LocalHour {
    if (!choice) return hour;
    if (hour.instant) throw ApiError.conflict("This Service time is already resolved", "SERVICE_TIME_ALREADY_RESOLVED");

    if (choice.kind === "offset" && hour.offsets.includes(choice.offset)) {
        return { ...hour, instant: instantAtOffset(hour, choice.offset), offsets: [] };
    }
    if (choice.kind === "time" && hour.offsets.length === 0) {
        const replacement = localHour(hour.date, choice.time, zone);
        if (replacement.instant) return replacement;
        throw ApiError.badRequest("The replacement local hour must identify one instant", "SERVICE_TIME_NOT_UNIQUE");
    }
    throw ApiError.badRequest("Choose an offset or local hour offered for this endpoint", "INVALID_SERVICE_TIME_CHOICE");
}

/** Find the first or last uniquely resolvable minute a replacement can use on this civil date. */
function replacementBound(date: Temporal.PlainDate, zone: string, edge: "start" | "end"): Date | null {
    if (!date.toZonedDateTime(zone).toPlainDate().equals(date)) return null;
    const step = edge === "start" ? 1 : -1;
    let candidate = date.toPlainDateTime(edge === "start" ? "00:00" : "23:59");
    while (candidate.toPlainDate().equals(date)) {
        try {
            return new Date(candidate.toZonedDateTime(zone, { disambiguation: "reject" }).epochMilliseconds);
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
        }
        candidate = candidate.add({ minutes: step });
    }
    return null;
}

function intervalBound(hour: LocalHour, zone: string, edge: "start" | "end"): Date | null {
    if (hour.instant) return hour.instant;
    const offset = edge === "start" ? hour.offsets[0] : hour.offsets.at(-1);
    return offset ? instantAtOffset(hour, offset) : replacementBound(hour.date, zone, edge);
}

export function requireServiceInterval(start: LocalHour, end: LocalHour, zone: string) {
    const earliestStart = intervalBound(start, zone, "start");
    const latestEnd = intervalBound(end, zone, "end");
    if (!earliestStart || !latestEnd || earliestStart >= latestEnd) {
        throw ApiError.badRequest("The Service must end after it starts", "INVALID_SERVICE_INTERVAL");
    }
}

/** A pending start stays open until its last possible occurrence or the instant the clock skips the announced hour. */
export function serviceStart({
    localDate,
    startTime,
    timeZone,
    startsAt,
    startOffsets,
    startReviewUntil,
}: {
    localDate: string;
    startTime: string;
    timeZone: string;
    startsAt: Date | null;
    startOffsets: string[];
    startReviewUntil?: Date | null;
}): Date {
    if (startsAt) return startsAt;
    if (startReviewUntil) return startReviewUntil;
    const lastOffset = startOffsets.at(-1);
    if (lastOffset) return new Date(Temporal.Instant.from(`${localDate}T${startTime}${lastOffset}`).epochMilliseconds);
    const civil = Temporal.PlainDateTime.from(`${localDate}T${startTime}`);
    const earlier = civil.toZonedDateTime(timeZone, { disambiguation: "earlier" });
    const later = civil.toZonedDateTime(timeZone, { disambiguation: "later" });
    const transition = earlier.getTimeZoneTransition("next");
    return new Date(
        transition && transition.epochMilliseconds <= later.epochMilliseconds ? transition.epochMilliseconds : later.epochMilliseconds,
    );
}

/** The date it is now where the Church is. */
export const churchToday = ({ church }: { church: { timeZone: string } }) => Temporal.Now.plainDateISO(church.timeZone);
