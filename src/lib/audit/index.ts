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

/**
 * Records who did what (auditLog table + structured log).
 * - Without `tx`: failures never break the main operation — they are only logged.
 * - With `tx` (inside `db.$transaction`): the record is part of the transaction — committed or rolled back with it.
 */
export async function audit(event: AuditEvent, tx?: Prisma.TransactionClient) {
    if (!env.AUDIT_LOG_ENABLED) return;

    const log = await getLogger();
    const requestId = log.bindings().requestId as string | undefined;

    try {
        await (tx ?? db).auditLog.create({ data: { ...event, requestId } });
        log.info({ audit: event }, `audit: ${event.action}`);
    } catch (error) {
        log.error({ err: error, audit: event }, "failed to record audit event");
        // Inside a transaction the failed statement already aborted it: let the caller's transaction fail
        if (tx) throw error;
    }
}

/** Maintenance: entries older than AUDIT_LOG_RETENTION_DAYS (0 keeps everything). */
export async function deleteOldAuditLogs() {
    if (env.AUDIT_LOG_RETENTION_DAYS === 0) return 0;
    const before = new Date(Date.now() - env.AUDIT_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const { count } = await db.auditLog.deleteMany({ where: { createdAt: { lt: before } } });
    return count;
}
