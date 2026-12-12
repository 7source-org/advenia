import { z } from "zod";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";

// Contract of the audit log (who did what, when) — read-only: entries are written by services through `audit()`.

/**
 * A login that acted. `name` and `email` are null once they are gone: their login deleted or, inside a Church, removed
 * from that Church ("Removed person")
 */
export const auditActorSchema = z.object({ id: z.string(), name: z.string().nullable(), email: z.string().nullable() });
export type AuditActor = z.infer<typeof auditActorSchema>;

export const auditLogEntrySchema = z.object({
    id: z.string(),
    /** `entity.action`, e.g. "user.update", "webhook.create" */
    action: z.string(),
    /** Brought by a Church import: done on the source Instance, by one of its logins or its system (`user` is null) */
    imported: z.boolean(),
    /** Who did it (null = the system, or an imported entry) */
    user: auditActorSchema.nullable(),
    entity: z.string().nullable(),
    entityId: z.string().nullable(),
    /**
     * For a `person` entry, the Person's current name; null when they are gone (removed from the Church whose log this
     * is, or their login deleted: shown as "Removed person") and for other entities
     */
    entityName: z.string().nullable(),
    metadata: z.unknown(),
    /** Correlates with the application logs of the same request */
    requestId: z.string().nullable(),
    createdAt: z.date(),
});

export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

export const listAuditLogsQuery = paginationQuery.extend({
    /** Exact action, or a prefix ending in "." (e.g. "user." for every user event) */
    action: z.string().trim().min(1).max(100).optional(),
    userId: z.string().min(1).optional(),
    entity: z.string().min(1).optional(),
    entityId: z.string().min(1).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    sort: sortQuery(["createdAt", "action"], "createdAt:desc"),
});

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuery>;
