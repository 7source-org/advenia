// Pure local wall-clock interval and Unavailability matching logic (no database or framework imports).
// Everything compares local wall-clock strings ("YYYY-MM-DDTHH:mm", which sort in time order) in the Church's time
// zone, as Service times are kept (ADR 0007): nothing converts zones.

/** Minimal Service time shape needed to evaluate Unavailability and Service-overlap intervals. */
export type IntervalService = {
    id: string;
    localDate: string;
    startTime: string;
    endTime: string;
    endsNextDay: boolean;
    timeStatus: "resolved" | "pending";
    status: "scheduled" | "cancelled";
};

/** An Unavailability as interval matching reads it: its period, never its reason. */
export type HoldingUnavailability = {
    id: string;
    kind: "dates" | "weekly";
    startDate: string;
    endDate: string | null;
    weekday: number | null;
    startTime: string | null;
    endTime: string | null;
};

export type LocalInterval = readonly [start: string, end: string];

const DAY_MS = 24 * 60 * 60 * 1000;

export const isoDateOf = (value: Date): string => value.toISOString().slice(0, 10);
export const nextLocalDate = (date: string): string => isoDateOf(new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS));
export const previousLocalDate = (date: string): string => isoDateOf(new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS));
export const subtractLocalDays = (date: string, days: number): string =>
    isoDateOf(new Date(Date.parse(`${date}T00:00:00Z`) - days * DAY_MS));
const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Half-open: touching ends (a window ending at 21:00 and a Service starting at 21:00) do not overlap. */
export const intervalsOverlap = ([aStart, aEnd]: LocalInterval, [bStart, bEnd]: LocalInterval): boolean => aStart < bEnd && bStart < aEnd;

/** The Service's local interval: its date and start to its end, the next day when it ends next day. */
export const serviceIntervalOf = (service: Pick<IntervalService, "localDate" | "startTime" | "endTime" | "endsNextDay">): LocalInterval => [
    `${service.localDate}T${service.startTime}`,
    `${service.endsNextDay ? nextLocalDate(service.localDate) : service.localDate}T${service.endTime}`,
];

/** Whether two Services' local wall-clock intervals overlap (back-to-back Services do not). */
export const servicesOverlap = (
    a: Pick<IntervalService, "localDate" | "startTime" | "endTime" | "endsNextDay">,
    b: Pick<IntervalService, "localDate" | "startTime" | "endTime" | "endsNextDay">,
): boolean => intervalsOverlap(serviceIntervalOf(a), serviceIntervalOf(b));

/** The local dates a Service touches. */
const datesOf = (service: Pick<IntervalService, "localDate" | "endsNextDay">): string[] =>
    service.endsNextDay ? [service.localDate, nextLocalDate(service.localDate)] : [service.localDate];

/** Whether the Unavailability covers a local date (a one-day range's last day is its start; a weekly one holds from its start). */
function covers(unavailability: HoldingUnavailability, date: string): boolean {
    if (date < unavailability.startDate) return false;
    if (unavailability.kind === "weekly") {
        return weekdayOf(date) === unavailability.weekday && (unavailability.endDate === null || date <= unavailability.endDate);
    }
    return date <= (unavailability.endDate ?? unavailability.startDate);
}

/**
 * Whether an Unavailability applies to a Service: one of its local intervals (each covered date, all day or within its
 * hours) overlaps the Service's. A Service whose time is pending matches by its date only.
 */
export function appliesTo(unavailability: HoldingUnavailability, service: IntervalService): boolean {
    if (service.timeStatus === "pending") return covers(unavailability, service.localDate);
    const interval = serviceIntervalOf(service);
    return datesOf(service).some(
        (date) =>
            covers(unavailability, date) &&
            intervalsOverlap(
                [
                    `${date}T${unavailability.startTime ?? "00:00"}`,
                    unavailability.endTime ? `${date}T${unavailability.endTime}` : `${nextLocalDate(date)}T00:00`,
                ],
                interval,
            ),
    );
}
