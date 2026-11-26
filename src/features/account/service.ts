import { listApiKeys } from "@/features/api-keys/service";
import { deleteAvatarFile } from "@/features/avatars/service";
import { getPreferences } from "@/features/preferences/service";
import { getCurrentUser } from "@/features/users/service";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { db } from "@/lib/db";
import { getLogger } from "@/lib/logger";
import type { AccountExport, DeleteAccountInput } from "./schemas";

// Privacy self-service (LGPD/GDPR): data portability (export) and the right to erasure (delete).

/** Everything the app stores about the user, in one JSON document. */
export async function exportAccountData(actor: Actor): Promise<AccountExport> {
    const [user, preferences, apiKeys, sessions, activity, links] = await Promise.all([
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
        // Every Link, inactive ones and those of deactivated Churches too: they are still data kept about the person
        db.link.findMany({
            where: { userId: actor.userId },
            select: { churchId: true, churchAdministrator: true, active: true, createdAt: true, church: { select: { name: true } } },
            orderBy: [{ church: { name: "asc" } }, { churchId: "asc" }],
        }),
    ]);
    await audit({ action: "user.export", userId: actor.userId, entity: "user", entityId: actor.userId });

    return {
        exportedAt: new Date(),
        user,
        preferences,
        apiKeys: apiKeys.map(({ name, access, createdAt, expiresAt, lastUsedAt }) => ({ name, access, createdAt, expiresAt, lastUsedAt })),
        sessions,
        activity,
        links: links.map(({ church, createdAt, ...link }) => ({
            churchId: link.churchId,
            churchName: church.name,
            churchAdministrator: link.churchAdministrator,
            active: link.active,
            linkedAt: createdAt,
        })),
    };
}

/**
 * Deletes the account and what belongs to it (sessions, logins, API keys, avatar). Audit entries stay (they are
 * the record that it happened) but no longer resolve to a name. Only from a signed-in session: a leaked API key
 * must not be able to erase an account.
 */
export async function deleteAccount(actor: Actor, input: DeleteAccountInput) {
    if (actor.via !== "session") {
        throw ApiError.forbidden("Deleting the account requires a signed-in session", "SESSION_REQUIRED");
    }
    const user = await getCurrentUser(actor);
    if (user.email.toLowerCase() !== input.confirmEmail.toLowerCase()) {
        throw ApiError.badRequest("The e-mail doesn't match the account", "EMAIL_CONFIRMATION_MISMATCH");
    }
    if (user.role === "admin") {
        const otherAdmins = await db.user.count({ where: { role: "admin", NOT: { banned: true }, id: { not: user.id } } });
        if (otherAdmins === 0) throw ApiError.conflict("The last active admin can't delete their account", "LAST_ADMIN");
    }

    await db.$transaction(async (tx) => {
        await tx.apikey.deleteMany({ where: { referenceId: user.id } });
        await tx.link.deleteMany({ where: { userId: user.id } });
        await tx.user.delete({ where: { id: user.id } }); // cascades to sessions and accounts
        await audit({ action: "user.delete", userId: user.id, entity: "user", entityId: user.id }, tx);
    });

    if (user.image) {
        await deleteAvatarFile(user.id).catch(async (error) =>
            (await getLogger()).warn({ err: error, userId: user.id }, "failed to delete the avatar of a deleted account"),
        );
    }
}
