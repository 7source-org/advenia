// The Invitations a Church import brings, not sent yet: one for each Person who had a login or a pending Invitation at
// the source. Those of its Church administrators go when the Church is first activated; the others when one of them asks.
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { ApiError } from "@/lib/api/errors";
import { audit, auditMany } from "@/lib/audit";
import { sessionActor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { enqueue, enqueueMany, transactionJobOptions } from "@/lib/jobs";
import type { JobPayloads } from "@/lib/jobs/definitions";
import { consumeRateLimit } from "@/lib/rate-limit";
import type { UnsentInvitations } from "./schemas";
import { effectiveIdentities, invitationEmail, inviterOf, lockChurch, newInvitationLink } from "./service";

type Tx = Prisma.TransactionClient;

/** Invitations sent by each job: a page per transaction, so a large Church never holds its lock for long. */
const PAGE_SIZE = 100;

/** Those that can be accepted once sent: of a Person without a login, with an e-mail and an active Link. */
const toSend = (churchId: string): Prisma.InvitationWhereInput => ({
    churchId,
    sentAt: null,
    person: { userId: null, email: { not: null }, links: { some: { churchId, active: true } } },
});

/**
 * Sends Invitations not sent yet, their e-mails queued in the same transaction, outside the inviter's budget: each goes
 * once. Run under the Church's lock. Returns how many went.
 */
async function sendUnsent(tx: Tx, context: ChurchContext, where: Prisma.InvitationWhereInput, take?: number): Promise<number> {
    const { actor, church } = context;
    const unsent = await tx.invitation.findMany({
        where: { ...toSend(church.id), ...where },
        select: { id: true, personId: true, asChurchAdministrator: true },
        orderBy: { id: "asc" },
        take,
    });
    if (unsent.length === 0) return 0;
    const inviterId = await inviterOf(context, tx);
    const identities = await effectiveIdentities([inviterId, ...unsent.map(({ personId }) => personId)], tx);
    const sentAt = new Date();
    const sent = unsent.map((invitation) => ({ ...invitation, link: newInvitationLink(sentAt) }));
    const values = Prisma.join(sent.map(({ id, link }) => Prisma.sql`(${id}, ${link.tokenHash})`));
    await tx.$executeRaw`
        UPDATE "invitation" AS i SET "tokenHash" = s."tokenHash", "sentAt" = ${sentAt}, "expiresAt" = ${sent[0]!.link.expiresAt},
            "inviterId" = ${inviterId}, "updatedAt" = ${sentAt}
        FROM (VALUES ${values}) AS s("id", "tokenHash") WHERE i."id" = s."id"`;
    await auditMany(
        sent.map(({ personId, asChurchAdministrator }) => ({
            ...{ action: "person.invite", userId: actor.userId, entity: "person", entityId: personId, churchId: church.id },
            metadata: { resend: false, asChurchAdministrator },
        })),
        tx,
    );
    const inviter = identities.get(inviterId)?.name ?? "";
    const emails = sent.flatMap(({ personId, link }) => {
        const invitee = identities.get(personId);
        return invitee?.email ? [invitationEmail(church, { ...invitee, email: invitee.email }, inviter, link.token)] : [];
    });
    // Behind the e-mails people are waiting for
    await enqueueMany("email.send", emails, transactionJobOptions(tx), { priority: -1 });
    return sent.length;
}

/** On an imported Church's first activation, under its lock: invites those who were its Church administrators. */
export async function inviteImportedAdministrators(tx: Tx, context: ChurchContext): Promise<void> {
    authorize(context.actor, "churches:manage");
    await sendUnsent(tx, context, { asChurchAdministrator: true });
}

/** For the Church's administrators, from a signed-in session: an API key must not e-mail everyone who had a login. */
function authorizeUnsent(context: ChurchContext) {
    if (context.actor.via !== "session") throw ApiError.forbidden("This requires a signed-in session", "SESSION_REQUIRED");
    authorize(context, "church:manage-people");
}

/** How many people who had a login or an Invitation before the import can still be invited. */
export async function countUnsentInvitations(context: ChurchContext): Promise<UnsentInvitations> {
    authorizeUnsent(context);
    return { count: await db.invitation.count({ where: toSend(context.church.id) }) };
}

/**
 * Invites everyone who had a login (or a pending Invitation) before the Church was imported and wasn't invited yet, in the
 * background: once an hour for each Church, outside the inviter's own budget. Returns how many are to be sent; none
 * spends nothing.
 */
export async function sendUnsentInvitations(context: ChurchContext): Promise<UnsentInvitations> {
    authorizeUnsent(context);
    const { actor, church } = context;
    return db.$transaction(async (tx) => {
        await lockChurch(tx, church.id);
        const count = await tx.invitation.count({ where: toSend(church.id) });
        if (count === 0) return { count };
        await consumeRateLimit(`unsent-invitations:${church.id}`, { points: 1, duration: 60 * 60 });
        await enqueue("persons.unsent-invitations", { churchId: church.id, userId: actor.userId }, transactionJobOptions(tx));
        await audit(
            {
                ...{ action: "person.invite-unsent", userId: actor.userId, entity: "church", entityId: church.id },
                ...{ churchId: church.id, metadata: { count } },
            },
            tx,
        );
        return { count };
    });
}

/**
 * Sends one page of the Invitations not sent yet and queues the next, while who asked still administers the Church and
 * the Church is active. Run again, it finds those sent already gone.
 */
export async function runUnsentInvitations(raw: unknown): Promise<void> {
    const input = z
        .object({ churchId: z.string().min(1), userId: z.string().min(1) })
        .parse(raw) satisfies JobPayloads["persons.unsent-invitations"];
    const login = await db.user.findUnique({ where: { id: input.userId }, select: { id: true, role: true } });
    if (!login) return;
    let context: ChurchContext;
    try {
        context = await resolveChurchContext(sessionActor(login), { id: input.churchId });
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) return;
        throw error;
    }
    if (!can(context, "church:manage-people")) return;
    await db.$transaction(async (tx) => {
        await lockChurch(tx, input.churchId);
        // Deactivated or deleted since: it sends nothing
        if (!(await tx.church.count({ where: { id: input.churchId, active: true, deletedAt: null } }))) return;
        const sent = await sendUnsent(tx, context, {}, PAGE_SIZE);
        if (sent === PAGE_SIZE) await enqueue("persons.unsent-invitations", input, transactionJobOptions(tx));
    });
}
