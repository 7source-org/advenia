import type { Prisma } from "@prisma/client";
import type { Service } from "@/features/services/schemas";
import { notDeleted } from "@/lib/db";
import { type HoldingUnavailability, appliesTo, isoDateOf, nextLocalDate, previousLocalDate, servicesOverlap } from "./intervals";

export { type HoldingUnavailability, appliesTo } from "./intervals";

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

/** Another Assignment of the same person in an overlapping Service: its Ministry and Service, never its Position. */
export type AssignedConflict = {
    kind: "assigned";
    assignmentId: string;
    ministryId: string;
    ministryName: string;
    serviceId: string;
    serviceName: string;
};

/** A cancelled Service, or one that has ended, shows and raises no Conflict. */
export function isLive(service: ConflictService, now: Date): boolean {
    if (service.status === "cancelled") return false;
    const end = service.endsAt ?? service.startsAt;
    return !end || end.getTime() > now.getTime();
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
        result.get(owner)?.unavailabilities.push({ ...row, startDate: isoDateOf(startDate), endDate: endDate && isoDateOf(endDate) });
    }
    return result;
}

/** An Assignment that holds a place: what an `assigned` Conflict names, and the Service it is in. */
export type HeldAssignment = {
    id: string;
    ministryId: string;
    ministryName: string;
    service: ConflictService & { name: string };
};

/**
 * The Draft, Pending and Confirmed Assignments of each active Link of a Church (or of `linkIds`), by Link id, in Services that are not
 * cancelled and may overlap a Service dated `from` to `to`: those of the day before (ending after midnight) and of the
 * day after (a Service dated `to` may end after midnight too) included. `publishedOnly` keeps
 * those of published Schedules (the person's own view never shows another Ministry's Draft).
 */
export async function assignmentsHeld(
    tx: Tx,
    {
        churchId,
        linkIds,
        from,
        to,
        publishedOnly = false,
    }: { churchId: string; linkIds?: readonly string[]; from: string; to: string; publishedOnly?: boolean },
): Promise<Map<string, HeldAssignment[]>> {
    const result = new Map<string, HeldAssignment[]>();
    if (linkIds && !linkIds.length) return result;
    const rows = await tx.assignment.findMany({
        where: {
            ...notDeleted,
            status: { not: "declined" },
            ...(linkIds && { linkId: { in: [...linkIds] } }),
            link: { churchId, active: true },
            schedule: {
                ...notDeleted,
                ...(publishedOnly && { status: "published" }),
                ministry: notDeleted,
                service: {
                    churchId,
                    ...notDeleted,
                    cancelledAt: null,
                    pausedAt: null,
                    localDate: { gte: previousLocalDate(from), lte: nextLocalDate(to) },
                },
            },
        },
        select: {
            id: true,
            linkId: true,
            schedule: {
                select: {
                    ministry: { select: { id: true, name: true } },
                    service: {
                        select: {
                            id: true,
                            name: true,
                            localDate: true,
                            startTime: true,
                            endTime: true,
                            endsNextDay: true,
                            startsAt: true,
                            endsAt: true,
                        },
                    },
                },
            },
        },
        orderBy: [{ schedule: { service: { localDate: "asc" } } }, { schedule: { service: { startTime: "asc" } } }, { id: "asc" }],
    });
    for (const { id, linkId, schedule } of rows) {
        const { service, ministry } = schedule;
        const held: HeldAssignment = {
            id,
            ministryId: ministry.id,
            ministryName: ministry.name,
            service: { ...service, status: "scheduled", timeStatus: service.startsAt && service.endsAt ? "resolved" : "pending" },
        };
        const list = result.get(linkId!);
        if (list) list.push(held);
        else result.set(linkId!, [held]);
    }
    return result;
}

/**
 * The `assigned` Conflicts at a Service of one person's held Assignments, but `except` (the Assignment being read):
 * those in Services still live whose local intervals overlap it (back-to-back Services do not).
 */
export const assignedAt = (held: readonly HeldAssignment[], service: ConflictService, now: Date, except?: string): AssignedConflict[] =>
    held
        .filter(({ id, service: other }) => id !== except && isLive(other, now) && servicesOverlap(other, service))
        .map(({ id, ministryId, ministryName, service: other }) => ({
            kind: "assigned",
            assignmentId: id,
            ministryId,
            ministryName,
            serviceId: other.id,
            serviceName: other.name,
        }));

/** The first and last local dates of some Services, which bound the Conflicts read for them. */
export function dateSpan(services: readonly Pick<ConflictService, "localDate">[]): { from: string; to: string } {
    const dates = services.map(({ localDate }) => localDate).sort();
    return { from: dates[0]!, to: dates.at(-1)! };
}

/**
 * One person's Conflicts at a Service: the Unavailabilities holding for them that apply, then their other held
 * Assignments that overlap it (but `except`, the Assignment being read).
 */
export const conflictsAt = (
    { holding, held }: { holding: readonly HoldingUnavailability[]; held: readonly HeldAssignment[] },
    service: ConflictService,
    now: Date,
    except?: string,
): (UnavailableConflict | AssignedConflict)[] => [...unavailableAt(holding, service), ...assignedAt(held, service, now, except)];
