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
import type { AuditActor, AuditLogEntry, ListAuditLogsQuery } from "./schemas";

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

/**
 * For another feature's history, whose own service authorized the read: a Church's entries about some kinds of its
 * records, named as the Church's log names them.
 */
export async function churchEntityEntries(
    churchId: string,
    entities: string[],
    query: Pick<ListAuditLogsQuery, "page" | "pageSize" | "sort">,
): Promise<Paginated<AuditLogEntry>> {
    return listEntries(churchId, query, entities);
}

async function listEntries(
    churchId: string | null,
    query: Pick<ListAuditLogsQuery, "page" | "pageSize" | "sort"> & Partial<ListAuditLogsQuery>,
    entities?: string[],
): Promise<Paginated<AuditLogEntry>> {
    const where: Prisma.AuditLogWhereInput = {
        churchId,
        ...(entities && { entity: { in: entities } }),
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
                imported: true,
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
 * For another feature's list, whose own service authorized the read: the entries of one action about some of a Church's
 * records, newest first, and who acted, named as the Church's log names them. `alsoNamed` resolves other logins along.
 */
export async function churchActsOn(
    churchId: string,
    { action, entity, entityIds }: { action: string; entity: string; entityIds: string[] },
    alsoNamed: readonly string[] = [],
) {
    const entries = await db.auditLog.findMany({
        where: { churchId, action, entity, entityId: { in: entityIds } },
        select: { entityId: true, userId: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const names = await actorsOf(churchId, [...new Set([...alsoNamed, ...entries.flatMap(({ userId }) => userId ?? [])])]);
    const actor = (id: string): AuditActor => names.get(id) ?? { id, name: null, email: null };
    return { entries, actor };
}

/**
 * The names of the logins that acted. In a Church's log, only of who is still one of its people (active or not) or an
 * Instance administrator (who acts in any Church): someone removed from the Church is a removed person there.
 */
async function actorsOf(churchId: string | null, userIds: string[]) {
    const identities = await loginIdentities(userIds);
    const shown = churchId && identities.size > 0 ? await namedInChurches([churchId], [...identities.keys()]) : () => true;
    return new Map(
        [...identities].filter(([id]) => shown(churchId ?? "", id)).map(([id, { name, email }]) => [id, { id, name, email } as const]),
    );
}

/**
 * Whose name each Church's log shows among these logins: who is still one of its people (active or not) or an Instance
 * administrator (who acts in any Church). Someone removed from a Church is a removed person there.
 */
async function namedInChurches(churchIds: readonly string[], userIds: string[]): Promise<(churchId: string, userId: string) => boolean> {
    const [linked, logins] = await Promise.all([
        db.link.findMany({
            where: { churchId: { in: [...churchIds] }, person: { userId: { in: userIds } } },
            select: { churchId: true, person: { select: { userId: true } } },
        }),
        db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, role: true } }),
    ]);
    const administrators = new Set(logins.filter(({ role }) => can({ role: toRole(role) }, "churches:manage")).map(({ id }) => id));
    const kept = new Set(linked.map((row) => `${row.churchId}:${row.person.userId}`));
    return (churchId, userId) => administrators.has(userId) || kept.has(`${churchId}:${userId}`);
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
        select: { id: true, churchId: true, action: true, userId: true, imported: true, createdAt: true, metadata: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const ids = [...new Set(rows.flatMap(({ userId }) => (userId ? [userId] : [])))];
    const [identities, named] = await Promise.all([loginIdentities(ids), namedInChurches(churchIds, ids)]);
    const result = new Map<string, PersonPrivacyHistory[]>(churchIds.map((id) => [id, []]));
    for (const row of rows) {
        if (!row.churchId) continue;
        const ownAct = row.userId
            ? row.userId === subject?.userId
            : ["consent.give", "consent.refuse", "consent.revoke"].includes(row.action);
        const name = row.userId && named(row.churchId, row.userId) ? identities.get(row.userId)?.name : null;
        const fields = z.object({ fields: z.array(z.string()) }).safeParse(row.metadata);
        result.get(row.churchId)?.push({
            action: row.action,
            date: row.createdAt,
            actor: ownAct
                ? { kind: "you", name: null }
                : name
                  ? { kind: "person", name }
                  : { kind: row.imported ? "source" : "removed", name: null },
            fields: fields.success ? fields.data.fields : [],
        });
    }
    return result;
}
