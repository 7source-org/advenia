import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { db } from "@/lib/db";
import type { AuditLogEntry, ListAuditLogsQuery } from "./schemas";

// Audit log viewer. Entries are written by `audit()` (src/lib/audit) and removed after AUDIT_LOG_RETENTION_DAYS.

/** The instance-level audit log (Instance administrator): acts outside any Church — never what happened inside one. */
export async function listAuditLogs(actor: Actor, query: ListAuditLogsQuery): Promise<Paginated<AuditLogEntry>> {
    authorize(actor, "audit:read");
    return listEntries(null, query);
}

/** One Church's audit log: its Church administrators', and any Church's for the Instance administrator. */
export async function listChurchAuditLogs(context: ChurchContext, query: ListAuditLogsQuery): Promise<Paginated<AuditLogEntry>> {
    authorize(context, "church:audit");
    return listEntries(context.church.id, query);
}

async function listEntries(churchId: string | null, query: ListAuditLogsQuery): Promise<Paginated<AuditLogEntry>> {
    const where: Prisma.AuditLogWhereInput = {
        churchId,
        ...(query.action && (query.action.endsWith(".") ? { action: { startsWith: query.action } } : { action: query.action })),
        ...(query.userId && { userId: query.userId }),
        ...(query.entity && { entity: query.entity }),
        ...(query.entityId && { entityId: query.entityId }),
        ...((query.from || query.to) && { createdAt: { gte: query.from, lte: query.to } }),
    };

    const [rows, total] = await Promise.all([
        db.auditLog.findMany({
            where,
            select: {
                id: true,
                action: true,
                userId: true,
                entity: true,
                entityId: true,
                metadata: true,
                requestId: true,
                createdAt: true,
            },
            orderBy: toPrismaOrderBy(query.sort),
            ...toPrismaPage(query),
        }),
        db.auditLog.count({ where }),
    ]);

    // No foreign key (entries outlive deleted users): resolve the names of this page in one query
    const userIds = [...new Set(rows.map((row) => row.userId).filter((id) => id !== null))];
    const users = new Map(
        (await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]),
    );

    return {
        data: rows.map(({ userId, ...row }) => ({
            ...row,
            user: userId ? (users.get(userId) ?? { id: userId, name: null, email: null }) : null,
        })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}
