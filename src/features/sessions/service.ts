import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { db } from "@/lib/db";
import type { UserSession } from "./schemas";

// Where the user is signed in, and signing out other devices. Like API keys, only from a signed-in session: a
// leaked key must not be able to see or end the owner's sessions.

function assertInteractive(actor: Actor): asserts actor is Actor & { sessionId: string } {
    if (actor.via !== "session" || !actor.sessionId) {
        throw ApiError.forbidden("Sessions can only be managed from a signed-in session", "SESSION_REQUIRED");
    }
}

export async function listSessions(actor: Actor): Promise<UserSession[]> {
    assertInteractive(actor);
    const sessions = await db.session.findMany({
        where: { userId: actor.userId, expiresAt: { gt: new Date() } },
        select: { id: true, createdAt: true, updatedAt: true, expiresAt: true, ipAddress: true, userAgent: true },
        orderBy: { updatedAt: "desc" },
    });
    return sessions.map(({ updatedAt, ...session }) => ({ ...session, lastActiveAt: updatedAt, current: session.id === actor.sessionId }));
}

/** Signs one device out. The current session ends with sign-out instead. */
export async function revokeSession(actor: Actor, id: string) {
    assertInteractive(actor);
    if (id === actor.sessionId) throw ApiError.badRequest("Use sign-out to end the current session", "CURRENT_SESSION");
    const { count } = await db.session.deleteMany({ where: { id, userId: actor.userId } });
    if (!count) throw ApiError.notFound("Session not found", "SESSION_NOT_FOUND");
    await audit({ action: "session.revoke", userId: actor.userId, entity: "session", entityId: id });
}

/** Signs every other device out (e.g. after losing a phone). Returns how many sessions ended. */
export async function revokeOtherSessions(actor: Actor) {
    assertInteractive(actor);
    const { count } = await db.session.deleteMany({ where: { userId: actor.userId, id: { not: actor.sessionId } } });
    await audit({ action: "session.revoke-others", userId: actor.userId, metadata: { count } });
    return { revoked: count };
}

export async function signOutCurrentSession(actor: Actor) {
    assertInteractive(actor);
    await db.session.deleteMany({ where: { id: actor.sessionId, userId: actor.userId } });
    await audit({ action: "session.sign-out", userId: actor.userId });
}
