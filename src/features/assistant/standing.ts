import type { Prisma } from "@prisma/client";
import type { Actor } from "@/lib/auth";
import { type Permission, can } from "@/lib/auth/permissions";
import { db } from "@/lib/db";

// The standing under which the assistant read something: what a reply, a summary or a task's journal was read with.
// A later grant must not restore a former leadership: the actual leadership ids are recorded, not the Ministries.

export type Standing = { instance: Permission[]; administrator: boolean; leaderships: string[] };
/** Instance permissions that let a tool read beyond the Church: losing one hides what was read with it. */
const instancePermissions: Permission[] = [
    "users:read",
    "users:manage",
    "audit:read",
    "instance:manage-whatsapp",
    "instance:manage-ai",
    "churches:manage",
];
export const noStanding: Standing = { instance: [], administrator: false, leaderships: [] };

/** The Person's standing on a Link now. */
export async function standing(actor: Actor, linkId: string, tx: Prisma.TransactionClient = db): Promise<Standing> {
    const link = await tx.link.findUniqueOrThrow({
        where: { id: linkId },
        select: {
            churchAdministrator: true,
            ministryLeaders: { where: { deletedAt: null, ministry: { deletedAt: null } }, select: { id: true } },
        },
    });
    return {
        instance: instancePermissions.filter((permission) => can(actor, permission)),
        administrator: link.churchAdministrator,
        leaderships: link.ministryLeaders.map((l) => l.id),
    };
}

/** Whether the current standing still holds all of a recorded one (null: recorded before standings were). */
export function holds(recorded: Standing | null | undefined, current: Standing) {
    return (
        !!recorded &&
        recorded.instance.every((permission) => current.instance.includes(permission)) &&
        (!recorded.administrator || current.administrator) &&
        recorded.leaderships.every((id) => current.leaderships.includes(id))
    );
}

/** Every given standing together: what someone must hold to read all that was read under them. */
export function widest(standings: Standing[]): Standing {
    return {
        instance: [...new Set(standings.flatMap((s) => s.instance))],
        administrator: standings.some((s) => s.administrator),
        leaderships: [...new Set(standings.flatMap((s) => s.leaderships))],
    };
}

/** A standing as a JSON column stores it. */
export const storable = (value: Standing) => value as unknown as Prisma.InputJsonValue;

/** A stored standing, or null when it is not one. */
export function storedStanding(value: Prisma.JsonValue | null | undefined): Standing | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const { instance, administrator, leaderships } = value as Record<string, unknown>;
    if (!Array.isArray(instance) || typeof administrator !== "boolean" || !Array.isArray(leaderships)) return null;
    return { instance: instance as Permission[], administrator, leaderships: leaderships as string[] };
}

/** What a stored message was read under: none recorded (a request, a reply no tool or context fed) restricts nothing. */
export function readUnder(value: Prisma.JsonValue | null): Standing | null {
    return value === null ? noStanding : storedStanding(value);
}
