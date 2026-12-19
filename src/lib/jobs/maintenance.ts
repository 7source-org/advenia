import { cleanupKnowledge } from "@/features/assistant/knowledge-index";
import { deleteExpiredIdempotencyKeys } from "@/lib/api/idempotency";
import { cleanupAssistantMemory } from "@/features/assistant/lifecycle";
import { endChurchImports } from "@/features/church-transfer/church-import";
import { endChurchExports } from "@/features/church-transfer/service";
import { deleteOldResendWebhookEvents } from "@/features/notifications/resend-delivery";
import { expireNotifications } from "@/features/notifications/service";
import { deleteOrphanPhotos } from "@/features/persons/service";
import { expireResponseLinks } from "@/features/response-links/service";
import { expireUnavailabilities } from "@/features/unavailability/service";
import { deleteStaleUploads } from "@/features/uploads/service";
import { deleteOldAuditLogs } from "@/lib/audit";
import { expireResendSubmissions } from "@/lib/email/resend-submission";
import { logger } from "@/lib/logger";
import { deleteOldWebhookDeliveries } from "@/lib/webhooks";

/** Daily housekeeping. Each cleanup is independent: one failing doesn't stop the others. */
export async function cleanup() {
    const tasks: Record<string, () => Promise<number>> = {
        "idempotency-keys": deleteExpiredIdempotencyKeys,
        "webhook-deliveries": deleteOldWebhookDeliveries,
        "resend-submissions": expireResendSubmissions,
        "resend-webhook-events": deleteOldResendWebhookEvents,
        "audit-logs": deleteOldAuditLogs,
        uploads: deleteStaleUploads,
        "person-photos": deleteOrphanPhotos,
        notifications: () => expireNotifications(),
        "response-links": () => expireResponseLinks(),
        unavailabilities: expireUnavailabilities,
        "church-exports": endChurchExports,
        "church-imports": endChurchImports,
        "assistant-memory": () => cleanupAssistantMemory(),
        "assistant-knowledge": cleanupKnowledge,
    };

    for (const [name, task] of Object.entries(tasks)) {
        try {
            const removed = await task();
            logger.info({ task: name, removed }, "maintenance cleanup");
        } catch (error) {
            logger.error({ err: error, task: name }, "maintenance cleanup failed");
        }
    }
}
