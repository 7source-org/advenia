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

function instantAtOffset({ date, time }: LocalHour, offset: string): Date {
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

export function requireServiceInterval(start: LocalHour, end: LocalHour) {
    // If one or both hours repeat, refuse choices that would leave no possible chronological interval.
    const earliestStart = start.instant ?? (start.offsets.length ? instantAtOffset(start, start.offsets[0]) : null);
    const latestEnd = end.instant ?? (end.offsets.length ? instantAtOffset(end, end.offsets[end.offsets.length - 1]) : null);
    if (earliestStart && latestEnd && earliestStart >= latestEnd) {
        throw ApiError.badRequest("The Service must end after it starts", "INVALID_SERVICE_INTERVAL");
    }
}
