import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";

export type AuditEvent = {
    /** E.g. "user.sign-in", "document.delete" — format `entity.action` */
    action: string;
    userId?: string | null;
    entity?: string;
    entityId?: string;
    metadata?: Prisma.InputJsonValue;
    /** The Church the act happened in — its audit log shows it; omitted for an instance-level act */
    churchId?: string;
};

/** The request's logger and id, which every entry carries. */
async function auditContext() {
    const log = await getLogger();
    return { log, requestId: log.bindings().requestId as string | undefined };
}

/**
 * Records who did what (auditLog table + structured log).
 * - Without `tx`: failures never break the main operation — they are only logged.
 * - With `tx` (inside `db.$transaction`): the record is part of the transaction — committed or rolled back with it.
 */
export async function audit(event: AuditEvent, tx?: Prisma.TransactionClient) {
    if (!env.AUDIT_LOG_ENABLED) return;

    const { log, requestId } = await auditContext();

    try {
        await (tx ?? db).auditLog.create({ data: { ...event, requestId } });
        log.info({ audit: event }, `audit: ${event.action}`);
    } catch (error) {
        log.error({ err: error, audit: event }, "failed to record audit event");
        // Inside a transaction the failed statement already aborted it: let the caller's transaction fail
        if (tx) throw error;
    }
}

/**
 * Records several events of one operation inside its transaction, in one statement (a removal of many Links); a
 * failure fails the transaction, as `audit` with `tx` does.
 */
export async function auditMany(events: readonly AuditEvent[], tx: Prisma.TransactionClient) {
    if (!env.AUDIT_LOG_ENABLED || events.length === 0) return;
    const { log, requestId } = await auditContext();
    try {
        await tx.auditLog.createMany({ data: events.map((event) => ({ ...event, requestId })) });
    } catch (error) {
        log.error({ err: error, audit: events[0], count: events.length }, "failed to record audit events");
        throw error;
    }
    for (const event of events) log.info({ audit: event }, `audit: ${event.action}`);
}

/**
 * Records `event` unless an entry of the same action, user and Church already carries this `key` (in `metadata.once`):
 * e.g. a visit once per session. Concurrent calls with one key wait for each other, so only one entry is written.
 */
export async function auditOnce(event: AuditEvent, key: string) {
    if (!env.AUDIT_LOG_ENABLED) return;
    await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`audit:${event.action}:${key}`}))`;
        const recorded = await tx.auditLog.findFirst({
            where: {
                action: event.action,
                userId: event.userId,
                churchId: event.churchId ?? null,
                metadata: { path: ["once"], equals: key },
            },
            select: { id: true },
        });
        const metadata = { ...(event.metadata as Prisma.JsonObject | undefined), once: key };
        if (!recorded) await audit({ ...event, metadata }, tx);
    });
}

/** Maintenance: entries older than AUDIT_LOG_RETENTION_DAYS (0 keeps everything). */
export async function deleteOldAuditLogs() {
    if (env.AUDIT_LOG_RETENTION_DAYS === 0) return 0;
    const before = new Date(Date.now() - env.AUDIT_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const { count } = await db.auditLog.deleteMany({ where: { createdAt: { lt: before } } });
    return count;
}
