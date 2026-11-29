import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import type { PersonRemoved } from "@/features/persons/schemas";
import { assertAnotherAdministrator, effectiveIdentity, lockChurch, personNotFound } from "@/features/persons/service";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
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
 * "Remove a Link", in the caller's transaction (which holds the Church's lock): erases the Link and everything on it
 * (serving and leader marks, the Church administrator role, church office, notes, the Guest mark, the pending
 * Invitation and its token) and the Church's webhook deliveries naming the Person. A Person without a login goes too
 * (their photo file once the transaction commits, by `afterRemoval`); a login's Person keeps their other Links. The
 * marks that fall emit no events of their own. Audited as `link.remove` with its reason and no personal data: the
 * entries where the person acted or was the target stay, resolving to "Removed person". `actorUserId` null: no one
 * (retention). Not found when the Person has no Link in the Church.
 */
export async function removeLink(
    tx: Tx,
    { personId, churchId }: PersonRemoved,
    reason: RemovalReason,
    actorUserId: string | null,
): Promise<Removal> {
    const link = await tx.link.findUnique({
        where: { personId_churchId: { personId, churchId } },
        select: { id: true, person: { select: { userId: true, photoKey: true } } },
    });
    if (!link) throw personNotFound();

    await tx.ministryPerson.deleteMany({ where: { linkId: link.id } });
    await tx.ministryLeader.deleteMany({ where: { linkId: link.id } });
    await tx.invitation.deleteMany({ where: { personId, churchId } });
    await tx.webhookDelivery.deleteMany({ where: { personId, endpoint: { churchId } } });
    await tx.link.delete({ where: { id: link.id }, select: { id: true } });
    // A Person without a login is the Church's alone: it goes with its only Link
    const ownedByChurch = link.person.userId === null && (await tx.link.count({ where: { personId } })) === 0;
    if (ownedByChurch) await tx.person.delete({ where: { id: personId }, select: { id: true } });

    await audit({ action: "link.remove", userId: actorUserId, entity: "person", entityId: personId, churchId, metadata: { reason } }, tx);
    return { personId, churchId, photoKey: ownedByChurch ? link.person.photoKey : null };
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
 * not erase people. Ministry leaders and the Instance administrator never remove.
 */
export async function removePerson(context: ChurchContext, personId: string, input: RemovePersonInput): Promise<void> {
    authorize(context, "church:manage-people");
    const { actor, church } = context;
    if (actor.via !== "session") {
        throw ApiError.forbidden("Removing a Person's data requires a signed-in session", "SESSION_REQUIRED");
    }

    const removal = await db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const link = await tx.link.findUnique({
            where: { personId_churchId: { personId, churchId: church.id } },
            select: { id: true, active: true, churchAdministrator: true },
        });
        const identity = link && (await effectiveIdentity(personId));
        if (!link || !identity) throw personNotFound();
        if (input.confirmation.trim() !== identity.name.trim()) {
            throw ApiError.badRequest("The name typed isn't the Person's: nothing was removed", "CONFIRMATION_MISMATCH");
        }
        if (link.active && link.churchAdministrator) await assertAnotherAdministrator(tx, link.id, church.id);
        return removeLink(tx, { personId, churchId: church.id }, "administrator", actor.userId);
    });
    await afterRemoval([removal]);
}
