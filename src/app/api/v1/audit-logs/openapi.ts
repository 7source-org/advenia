import { auditLogEntrySchema, listAuditLogsQuery } from "@/features/audit/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const AuditLogEntry = auditLogEntrySchema.meta({ id: "AuditLogEntry" });
const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/audit-logs",
    tags: ["Audit"],
    summary: "Instance-level audit log (newest first)",
    description:
        "Who did what and when outside any Church: sign-ins, logins, Instance administrators named, Churches created and their slugs changed. What happens inside a Church is in `GET /api/v1/churches/{id}/audit-logs`. Instance administrators only (`audit:read`). Entries are kept for AUDIT_LOG_RETENTION_DAYS.",
    security: authenticated,
    request: { query: listAuditLogsQuery },
    responses: {
        200: { description: "Entries", content: { "application/json": { schema: paginatedSchema(AuditLogEntry) } } },
        400: error("Invalid filters"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission (audit:read)"),
    },
});
