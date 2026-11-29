import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import type { PersonRemoved } from "@/features/persons/schemas";
import { assertAnotherAdministrator, effectiveNames, lockChurch, lockLoginForDeletion, personNotFound } from "@/features/persons/service";
import { ApiError } from "@/lib/api/errors";
import { auditMany } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { db } from "@/lib/db";
import { getLogger } from "@/lib/logger";
import { deleteFile } from "@/lib/storage";
import { emitEvent } from "@/lib/webhooks";
import type { RemovalReason, RemovePersonInput } from "./schemas";

// The privacy feature: what a Church does with the personal data it keeps. In this slice, removal: one operation that
// erases a Link for good, whoever triggers it (a Church administrator, leaving, retention, a login or a Church deleted).

type Tx = Prisma.TransactionClient;

/** A Link removed: what `afterRemoval` tells and cleans once its transaction commits. */
export type Removal = PersonRemoved & {
    /** The photo file of a Person without a login that went with the Link */
    photoKey: string | null;
};

/**
 * "Remove a Link", for each Link given, in the caller's transaction (which holds the Churches' locks): erases the Link
 * and everything on it (serving and leader marks, the Church administrator role, church office, notes, the Guest mark,
 * the pending Invitation and its token) and that Church's webhook deliveries naming the Person. A Person without a
 * login goes too (their photo file once the transaction commits, by `afterRemoval`); a login's Person keeps their other
 * Links. The marks that fall emit no events of their own. Each is audited as `link.remove` with its reason and no
 * personal data: the entries where the person acted or was the target stay, resolving to "Removed person".
 * `actorUserId` null: no one (retention). Set-based, so a Church's every Link costs a few statements. Not found when
 * one of the Links doesn't exist.
 */
export async function removeLinks(
    tx: Tx,
    targets: readonly PersonRemoved[],
    reason: RemovalReason,
    actorUserId: string | null,
): Promise<Removal[]> {
    if (targets.length === 0) return [];
    const pairs = targets.map(({ personId, churchId }) => ({ personId, churchId }));
    const links = await tx.link.findMany({
        where: { OR: pairs },
        select: { id: true, personId: true, churchId: true, person: { select: { userId: true, photoKey: true } } },
    });
    if (links.length !== pairs.length) throw personNotFound();
    const linkIds = links.map(({ id }) => id);

    await tx.ministryPerson.deleteMany({ where: { linkId: { in: linkIds } } });
    await tx.ministryLeader.deleteMany({ where: { linkId: { in: linkIds } } });
    await tx.invitation.deleteMany({ where: { OR: pairs } });
    await tx.webhookDelivery.deleteMany({ where: { OR: pairs.map(({ personId, churchId }) => ({ personId, endpoint: { churchId } })) } });
    await tx.link.deleteMany({ where: { id: { in: linkIds } } });
    // A Person without a login is the Church's alone: it goes with its only Link
    const withoutLogin = [...new Set(links.flatMap(({ personId, person }) => (person.userId === null ? [personId] : [])))];
    const stillLinked = new Set(
        withoutLogin.length
            ? (await tx.link.findMany({ where: { personId: { in: withoutLogin } }, select: { personId: true } })).map(
                  ({ personId }) => personId,
              )
            : [],
    );
    const ownedByChurch = new Set(withoutLogin.filter((personId) => !stillLinked.has(personId)));
    if (ownedByChurch.size) await tx.person.deleteMany({ where: { id: { in: [...ownedByChurch] }, userId: null } });

    await auditMany(
        links.map(({ personId, churchId }) => ({
            action: "link.remove",
            userId: actorUserId,
            entity: "person",
            entityId: personId,
            churchId,
            metadata: { reason },
        })),
        tx,
    );
    return links.map(({ personId, churchId, person }) => ({
        personId,
        churchId,
        photoKey: ownedByChurch.has(personId) ? person.photoKey : null,
    }));
}

/**
 * Deleting a login, in its transaction: every Link of its Person removed (reason `accountDeletion`), then the Person.
 * Refused while the person is the last active administrator of a Church (`409 LAST_CHURCH_ADMINISTRATOR`, naming the
 * Churches). The login itself, its avatar and the rest of the account are the caller's to delete; `afterRemoval` tells
 * each Church once the transaction commits.
 */
export async function removeLoginPerson(tx: Tx, userId: string): Promise<Removal[]> {
    const login = await lockLoginForDeletion(userId, tx);
    if (!login) return [];
    const { personId, churchIds } = login;
    const removals = await removeLinks(
        tx,
        churchIds.map((churchId) => ({ personId, churchId })),
        "accountDeletion",
        userId,
    );
    await tx.person.delete({ where: { id: personId }, select: { id: true } });
    return removals;
}

/**
 * Deleting a Church (logical, ADR 0004), in its transaction: every Link in it removed (reason `churchDeletion`). The
 * Church row, its Ministries and its audit log stay. A deleted Church delivers no events: call `afterRemoval` with
 * `announce: false`.
 */
export async function removeChurchLinks(tx: Tx, churchId: string, actorUserId: string): Promise<Removal[]> {
    const links = await tx.link.findMany({ where: { churchId }, select: { personId: true } });
    return removeLinks(
        tx,
        links.map(({ personId }) => ({ personId, churchId })),
        "churchDeletion",
        actorUserId,
    );
}

/**
 * After the removals committed: `person.removed` in each Church (unless `announce` is false: a deleted Church delivers
 * nothing anyway), telling its integrations to erase what they hold, and the photo files deleted. A storage failure
 * is only logged: the file is orphaned, never served, and the maintenance cleanup collects it.
 */
export async function afterRemoval(removals: readonly Removal[], { announce = true }: { announce?: boolean } = {}) {
    for (const { personId, churchId, photoKey } of removals) {
        if (announce) await emitEvent({ churchId, type: "person.removed", data: { personId, churchId }, personId });
        if (photoKey) {
            await deleteFile(photoKey).catch(async (error: unknown) =>
                (await getLogger()).warn({ err: error, key: photoKey }, "failed to delete a removed Person's photo file"),
            );
        }
    }
}

/**
 * A Church administrator removes a Person's data from the Church, active or not, without deactivating them first:
 * "remove a Link" with the reason `administrator`, confirmed by the Person's name typed (`400 CONFIRMATION_MISMATCH`).
 * Removing another administrator drops the role with the Link; the last active one is never removed
 * (`409 LAST_CHURCH_ADMINISTRATOR`). Only from a signed-in session (`403 SESSION_REQUIRED`): a leaked API key must
 * not erase people. Ministry leaders never remove, nor does the Instance administrator until named the Church's
 * administrator.
 */
export async function removePerson(context: ChurchContext, personId: string, input: RemovePersonInput): Promise<void> {
    authorize(context, "church:manage-people");
    const { actor, church } = context;
    if (actor.via !== "session") {
        throw ApiError.forbidden("Removing a Person's data requires a signed-in session", "SESSION_REQUIRED");
    }

    const removals = await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const link = await tx.link.findUnique({
            where: { personId_churchId: { personId, churchId: church.id } },
            select: { id: true, active: true, churchAdministrator: true },
        });
        // Read under the Church's lock, in this transaction: the name confirmed is the one removed
        if (!link) throw personNotFound();
        const name = (await effectiveNames([personId], tx)).get(personId) ?? "";
        if (input.confirmation.trim() !== name.trim()) {
            throw ApiError.badRequest("The name typed isn't the Person's: nothing was removed", "CONFIRMATION_MISMATCH");
        }
        if (link.active && link.churchAdministrator) await assertAnotherAdministrator(tx, link.id, church.id);
        return removeLinks(tx, [{ personId, churchId: church.id }], "administrator", actor.userId);
    });
    await afterRemoval(removals);
}
