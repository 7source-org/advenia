import { listApiKeys } from "@/features/api-keys/service";
import { deleteAvatarFile } from "@/features/avatars/service";
import { getPreferences } from "@/features/preferences/service";
import { afterRemoval, removeLoginPerson, exportOwnChurchData } from "@/features/privacy/service";
import { ownUnavailabilitiesForPrivacy } from "@/features/unavailability/service";
import { getCurrentUser } from "@/features/users/service";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { assertOtherAdministrator, lockAdministrators } from "@/lib/auth/administrators";
import { db } from "@/lib/db";
import { getLogger } from "@/lib/logger";
import type { AccountExport, DeleteAccountInput } from "./schemas";

// Privacy self-service (LGPD/GDPR): data portability (export) and the right to erasure (delete).

/** Everything the app stores about the user, in one JSON document. */
export async function exportAccountData(actor: Actor): Promise<AccountExport> {
    const [user, preferences, apiKeys, sessions, activity, links, unavailabilities] = await Promise.all([
        getCurrentUser(actor),
        getPreferences(actor),
        listApiKeys(actor),
        db.session.findMany({
            where: { userId: actor.userId },
            select: { createdAt: true, expiresAt: true, ipAddress: true, userAgent: true },
            orderBy: { createdAt: "desc" },
        }),
        db.auditLog.findMany({
            where: { userId: actor.userId },
            select: { action: true, entity: true, entityId: true, createdAt: true },
            orderBy: { createdAt: "desc" },
        }),
        exportOwnChurchData(actor),
        ownUnavailabilitiesForPrivacy(actor),
    ]);
    await audit({ action: "user.export", userId: actor.userId, entity: "user", entityId: actor.userId });

    return {
        exportedAt: new Date(),
        user,
        preferences,
        apiKeys: apiKeys.map(({ name, access, createdAt, expiresAt, lastUsedAt }) => ({ name, access, createdAt, expiresAt, lastUsedAt })),
        sessions,
        activity,
        unavailabilities,
        links,
    };
}

/**
 * Deletes the account and what belongs to it: every Link of its Person removed as "remove a Link" does (reason
 * `accountDeletion`: each Church told with `person.removed`, the deliveries naming the person erased in each), then the
 * Person, sessions, logins, API keys and the avatar. Refused for the last Instance administrator
 * (`LAST_ADMIN`) and for the last active administrator of a Church (`LAST_CHURCH_ADMINISTRATOR`, naming the Churches).
 * Audit entries stay (they are the record that it happened) but no longer resolve to a name. Only from a signed-in
 * session: a leaked API key must not be able to erase an account.
 */
export async function deleteAccount(actor: Actor, input: DeleteAccountInput) {
    if (actor.via !== "session") {
        throw ApiError.forbidden("Deleting the account requires a signed-in session", "SESSION_REQUIRED");
    }
    const user = await getCurrentUser(actor);
    if (user.email.toLowerCase() !== input.confirmEmail.toLowerCase()) {
        throw ApiError.badRequest("The e-mail doesn't match the account", "EMAIL_CONFIRMATION_MISMATCH");
    }

    const removals = await db.$transaction(async (tx) => {
        await lockAdministrators(tx);
        // Read again under the lock: the person may have been made an administrator meanwhile
        const { role } = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { role: true } });
        if (role === "admin") await assertOtherAdministrator(tx, user.id, "The last active admin can't delete their account");
        // Every Link as removal removes it (each Church told, its deliveries naming the person erased), then the Person
        const fromChurches = await removeLoginPerson(tx, user.id);
        await tx.apikey.deleteMany({ where: { referenceId: user.id } });
        await tx.user.delete({ where: { id: user.id } }); // cascades to sessions and accounts
        await audit({ action: "user.delete", userId: user.id, entity: "user", entityId: user.id }, tx);
        return fromChurches;
    });
    await afterRemoval(removals);

    if (user.image) {
        await deleteAvatarFile(user.id).catch(async (error) =>
            (await getLogger()).warn({ err: error, userId: user.id }, "failed to delete the avatar of a deleted account"),
        );
    }
}
