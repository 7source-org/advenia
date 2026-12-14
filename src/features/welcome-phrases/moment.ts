import { Temporal } from "@js-temporal/polyfill";

// Which part of which day an instant belongs to, in a time zone. The Sabbath runs from Friday 18:00 to Saturday 18:00,
// all year: it is not tied to sunset.

export type DayPart = "morning" | "afternoon" | "night";

export type Moment = {
    /** Local date; of a night, the one it began on (the hours after midnight belong to the day before) */
    date: string;
    part: DayPart;
    /** `friday` is its morning and afternoon: its night is already Sabbath */
    period: "weekday" | "friday" | "sabbath";
};

/** Each part begins at its hour, that instant included. */
const MORNING = 5;
const AFTERNOON = 12;
const NIGHT = 18;

const FRIDAY = 5;
const SATURDAY = 6;

function periodOf(weekday: number, part: DayPart): Moment["period"] {
    if (weekday === FRIDAY) return part === "night" ? "sabbath" : "friday";
    return weekday === SATURDAY && part !== "night" ? "sabbath" : "weekday";
}

/** The moment of an instant and when the next part of the day begins. */
export function momentAt(now: Date, timeZone: string): Moment & { endsAt: Date } {
    const local = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(timeZone);
    const today = local.toPlainDate();

    const beforeMorning = local.hour < MORNING;
    const night = beforeMorning || local.hour >= NIGHT;
    const part = night ? "night" : local.hour < AFTERNOON ? "morning" : "afternoon";
    const date = beforeMorning ? today.subtract({ days: 1 }) : today;

    const nextHour = { morning: AFTERNOON, afternoon: NIGHT, night: MORNING }[part];
    const end = (night ? date.add({ days: 1 }) : date).toZonedDateTime({ timeZone, plainTime: { hour: nextHour } });

    return {
        date: date.toString(),
        part,
        period: periodOf(date.dayOfWeek, part),
        endsAt: new Date(end.epochMilliseconds),
    };
}
