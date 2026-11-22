import { z } from "zod";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";

// Contract of the audit log (who did what, when) — read-only: entries are written by services through `audit()`.

export const auditLogEntrySchema = z.object({
    id: z.string(),
    /** `entity.action`, e.g. "user.update", "webhook.create" */
    action: z.string(),
    /** Who did it (null = the system) — the user may have been deleted since */
    user: z.object({ id: z.string(), name: z.string().nullable(), email: z.string().nullable() }).nullable(),
    entity: z.string().nullable(),
    entityId: z.string().nullable(),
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
