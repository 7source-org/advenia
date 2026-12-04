import type { Prisma } from "@prisma/client";
import type { Service } from "@/features/services/schemas";

// Conflicts (GLOSSARY.md): computed on every read, never stored, and nobody is told. The Schedules service calls these
// when it builds its representations. Everything here compares local wall-clock intervals ("YYYY-MM-DDTHH:mm" strings,
// which sort in time order) in the Church's time zone, as Service times are kept (ADR 0007): nothing converts zones.

type Tx = Prisma.TransactionClient;

/** What a Conflict needs of a Service: its local date and hours, whether they resolved, and whether it is still live. */
export type ConflictService = Pick<
    Service,
    "id" | "localDate" | "startTime" | "endTime" | "endsNextDay" | "timeStatus" | "status" | "startsAt" | "endsAt"
>;

export type UnavailableConflict = { kind: "unavailable"; unavailabilityId: string };

/** An Unavailability as Conflicts read it: its period, never its reason. */
export type HoldingUnavailability = {
    id: string;
    kind: "dates" | "weekly";
    startDate: string;
    endDate: string | null;
    weekday: number | null;
    startTime: string | null;
    endTime: string | null;
};

type LocalInterval = readonly [start: string, end: string];

const DAY = 24 * 60 * 60 * 1000;
const dateOf = (value: Date) => value.toISOString().slice(0, 10);
const nextDate = (date: string) => dateOf(new Date(Date.parse(`${date}T00:00:00Z`) + DAY));
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Half-open: touching ends (a window ending at 21:00 and a Service starting at 21:00) do not overlap. */
const overlaps = ([aStart, aEnd]: LocalInterval, [bStart, bEnd]: LocalInterval) => aStart < bEnd && bStart < aEnd;

/** The Service's local interval: its date and start to its end, the next day when it ends next day. */
const intervalOf = (service: ConflictService): LocalInterval => [
    `${service.localDate}T${service.startTime}`,
    `${service.endsNextDay ? nextDate(service.localDate) : service.localDate}T${service.endTime}`,
];

/** The local dates a Service touches. */
const datesOf = (service: ConflictService) =>
    service.endsNextDay ? [service.localDate, nextDate(service.localDate)] : [service.localDate];

/** A cancelled Service, or one that has ended, shows and raises no Conflict. */
export function isLive(service: ConflictService, now: Date): boolean {
    if (service.status === "cancelled") return false;
    const end = service.endsAt ?? service.startsAt;
    return !end || end.getTime() > now.getTime();
}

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
export function appliesTo(unavailability: HoldingUnavailability, service: ConflictService): boolean {
    if (service.timeStatus === "pending") return covers(unavailability, service.localDate);
    const interval = intervalOf(service);
    return datesOf(service).some(
        (date) =>
            covers(unavailability, date) &&
            overlaps(
                [
                    `${date}T${unavailability.startTime ?? "00:00"}`,
                    unavailability.endTime ? `${date}T${unavailability.endTime}` : `${nextDate(date)}T00:00`,
                ],
                interval,
            ),
    );
}

/** The `unavailable` Conflicts of one person at a Service, from the Unavailabilities holding for them in its Church. */
export const unavailableAt = (holding: readonly HoldingUnavailability[], service: ConflictService): UnavailableConflict[] =>
    holding.filter((unavailability) => appliesTo(unavailability, service)).map(({ id }) => ({ kind: "unavailable", unavailabilityId: id }));

/** One person's active Link in a Church and the Unavailabilities holding for them there. */
export type HoldingForLink = { personId: string; unavailabilities: HoldingUnavailability[] };

/**
 * The Unavailabilities holding for each active Link of a Church, by Link id: the Church's on that Link and the person's
 * own (an inactive Link has none: they apply nowhere until it is reactivated). Only those that may still cover `from` or
 * a later date. `linkIds` narrows it to some people; without it, every active Link of the Church.
 */
export async function unavailabilitiesHolding(
    tx: Tx,
    { churchId, linkIds, from }: { churchId: string; linkIds?: readonly string[]; from: string },
): Promise<Map<string, HoldingForLink>> {
    const result = new Map<string, HoldingForLink>();
    if (linkIds && !linkIds.length) return result;
    const links = await tx.link.findMany({
        where: { churchId, active: true, ...(linkIds && { id: { in: [...linkIds] } }) },
        select: { id: true, personId: true },
    });
    for (const { id, personId } of links) result.set(id, { personId, unavailabilities: [] });
    if (!links.length) return result;
    const linkOfPerson = new Map(links.map(({ id, personId }) => [personId, id]));
    const rows = await tx.unavailability.findMany({
        where: {
            OR: [{ linkId: { in: links.map(({ id }) => id) } }, { personId: { in: [...linkOfPerson.keys()] } }],
            AND: {
                OR: [
                    { endDate: { gte: new Date(`${from}T00:00:00Z`) } },
                    { endDate: null, kind: "weekly" },
                    { endDate: null, startDate: { gte: new Date(`${from}T00:00:00Z`) } },
                ],
            },
        },
        select: {
            id: true,
            linkId: true,
            personId: true,
            kind: true,
            startDate: true,
            endDate: true,
            weekday: true,
            startTime: true,
            endTime: true,
        },
        orderBy: [{ startDate: "asc" }, { id: "asc" }],
    });
    for (const { linkId, personId, startDate, endDate, ...row } of rows) {
        const owner = linkId ?? (personId ? linkOfPerson.get(personId) : undefined);
        if (!owner) continue;
        result.get(owner)?.unavailabilities.push({ ...row, startDate: dateOf(startDate), endDate: endDate && dateOf(endDate) });
    }
    return result;
}
