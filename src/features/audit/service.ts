import { z } from "zod";
import type { PersonPrivacyHistory } from "@/features/privacy/schemas";
import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { can, toRole } from "@/lib/auth/permissions";
import { effectiveNames, loginIdentities } from "@/features/persons/service";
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

    // No foreign key (entries outlive the people they name): resolve the names of this page, in a few queries
    const [users, persons] = await Promise.all([
        actorsOf(
            churchId,
            rows.flatMap(({ userId }) => (userId ? [userId] : [])),
        ),
        personsOf(
            churchId,
            rows.flatMap(({ entity, entityId }) => (entity === "person" && entityId ? [entityId] : [])),
        ),
    ]);

    return {
        data: rows.map(({ userId, ...row }) => ({
            ...row,
            entityName: (row.entity === "person" && row.entityId && persons.get(row.entityId)) || null,
            user: userId ? (users.get(userId) ?? { id: userId, name: null, email: null }) : null,
        })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/**
 * The names of the logins that acted. In a Church's log, only of who is still one of its people (active or not) or an
 * Instance administrator (who acts in any Church): someone removed from the Church is a removed person there.
 */
async function actorsOf(churchId: string | null, userIds: string[]) {
    const identities = await loginIdentities(userIds);
    let shown = (userId: string) => identities.has(userId);
    if (churchId && identities.size > 0) {
        const ids = [...identities.keys()];
        const [linked, logins] = await Promise.all([
            db.link.findMany({ where: { churchId, person: { userId: { in: ids } } }, select: { person: { select: { userId: true } } } }),
            db.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true } }),
        ]);
        const kept = new Set([
            ...linked.map(({ person }) => person.userId!),
            ...logins.filter(({ role }) => can({ role: toRole(role) }, "churches:manage")).map(({ id }) => id),
        ]);
        shown = (userId) => kept.has(userId);
    }
    return new Map([...identities].filter(([id]) => shown(id)).map(([id, { name, email }]) => [id, { id, name, email } as const]));
}

/** The names of the Persons entries are about: in a Church's log, only of who is still one of its people. */
async function personsOf(churchId: string | null, personIds: string[]): Promise<Map<string, string>> {
    if (personIds.length === 0) return new Map();
    const ids = churchId
        ? (await db.link.findMany({ where: { churchId, personId: { in: personIds } }, select: { personId: true } })).map(
              ({ personId }) => personId,
          )
        : personIds;
    return effectiveNames(ids);
}

/** Internal privacy reader; the caller must authorize access to the subject's Church data. */
export async function personPrivacyHistory(churchId: string, personId: string): Promise<PersonPrivacyHistory[]> {
    return (await personPrivacyHistories([churchId], personId)).get(churchId) ?? [];
}

/** Batched histories for an account export; actor names still obey each Church's removal boundary. */
export async function personPrivacyHistories(churchIds: readonly string[], personId: string): Promise<Map<string, PersonPrivacyHistory[]>> {
    if (!churchIds.length) return new Map();
    const [subject, merges] = await Promise.all([
        db.person.findUnique({ where: { id: personId }, select: { userId: true } }),
        db.auditLog.findMany({
            where: { churchId: { in: [...churchIds] }, entity: "person", entityId: personId, action: "person.login-link" },
            select: { churchId: true, metadata: true },
        }),
    ]);
    const mergedIds = new Map<string, string[]>();
    for (const row of merges) {
        const result = z.object({ mergedPersonId: z.string() }).safeParse(row.metadata);
        if (result.success && row.churchId)
            mergedIds.set(row.churchId, [...(mergedIds.get(row.churchId) ?? []), result.data.mergedPersonId]);
    }
    const rows = await db.auditLog.findMany({
        where: {
            OR: [
                ...churchIds.map((churchId) => ({
                    churchId,
                    entity: "person",
                    entityId: { in: [personId, ...(mergedIds.get(churchId) ?? [])] },
                })),
                {
                    churchId: { in: [...churchIds] },
                    entity: "ministry",
                    action: { in: ["ministry.leader-add", "ministry.leader-remove"] },
                    metadata: { path: ["leaderId"], equals: personId },
                },
            ],
        },
        select: { id: true, churchId: true, action: true, userId: true, createdAt: true, metadata: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const ids = [...new Set(rows.flatMap(({ userId }) => (userId ? [userId] : [])))];
    const [identities, linked, logins] = await Promise.all([
        loginIdentities(ids),
        db.link.findMany({
            where: { churchId: { in: [...churchIds] }, person: { userId: { in: ids } }, church: { deletedAt: null } },
            select: { churchId: true, person: { select: { userId: true } } },
        }),
        db.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true } }),
    ]);
    const administrators = new Set(logins.filter(({ role }) => can({ role: toRole(role) }, "churches:manage")).map(({ id }) => id));
    const kept = new Set(linked.map((row) => `${row.churchId}:${row.person.userId}`));
    const result = new Map<string, PersonPrivacyHistory[]>(churchIds.map((id) => [id, []]));
    for (const row of rows) {
        if (!row.churchId) continue;
        const ownAct = row.userId
            ? row.userId === subject?.userId
            : ["consent.give", "consent.refuse", "consent.revoke"].includes(row.action);
        const name =
            row.userId && (administrators.has(row.userId) || kept.has(`${row.churchId}:${row.userId}`))
                ? identities.get(row.userId)?.name
                : null;
        const fields = z.object({ fields: z.array(z.string()) }).safeParse(row.metadata);
        result.get(row.churchId)?.push({
            action: row.action,
            date: row.createdAt,
            actor: ownAct ? { kind: "you", name: null } : name ? { kind: "person", name } : { kind: "removed", name: null },
            fields: fields.success ? fields.data.fields : [],
        });
    }
    return result;
}
