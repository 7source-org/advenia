import type { MinistryLeader, MinistryPerson, MinistryPersonPosition } from "@/features/ministries/schemas";
import { formatPhone } from "@/lib/phone";

/** A leader as their row shows them. */
export type LeaderRow = {
    /** Their Person's */
    id: string;
    name: string;
    photo: string | null;
    minor: boolean;
    /** The viewer: they step down instead of being removed */
    self: boolean;
};

/** Someone who serves in the Ministry, as their row shows them. */
export type ServingRow = LeaderRow & {
    active: boolean;
    /** null: none, or the viewer may not see it */
    phone: { number: string; label: string } | null;
    email: string | null;
    allPositions: boolean;
    /** The Positions they are limited to; none for an inactive person, whose row does not show them */
    positions: MinistryPersonPosition[];
    /** Limited to Positions that were all archived, for who manages them */
    withoutPosition: boolean;
    /** Sent back when their Positions are saved; null: the viewer can't edit them */
    version: string | null;
};

// Both name every field they send: a record passed on whole would carry what the row does not show.

export const toLeaderRow = ({ personId, name, photo, minor = false }: MinistryLeader, viewerId?: string): LeaderRow => ({
    ...{ id: personId, name, photo, minor },
    self: personId === viewerId,
});

type ServingRowOptions = { viewerId?: string; country: string; canEditPositions: boolean };

export function toServingRow(person: MinistryPerson, { viewerId, country, canEditPositions }: ServingRowOptions): ServingRow {
    const active = person.active !== false;
    return {
        ...toLeaderRow(person, viewerId),
        active,
        phone: person.phone ? { number: person.phone, label: formatPhone(person.phone, country) } : null,
        email: person.email ?? null,
        allPositions: person.allPositions,
        positions: active ? person.positions.map(({ id, name }) => ({ id, name })) : [],
        withoutPosition: active && person.hasNoActivePositions === true,
        version: active && canEditPositions ? (person.updatedAt?.toISOString() ?? null) : null,
    };
}
