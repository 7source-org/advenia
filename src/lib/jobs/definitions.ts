import type { Queue } from "pg-boss";
import { MAX_DELIVERY_ATTEMPTS } from "@/features/notifications/schemas";
import type { EmailJob } from "@/lib/email";

// Registry of every background job: payload type, queue policy (retries, timeouts) and optional cron schedule.
// Handlers are loaded lazily so enqueueing a job doesn't import the code that runs it.

export type JobPayloads = {
    "email.send": EmailJob;
    "assistant.result": { id: string; revision: number };
    "assistant.private": { id: string };
    "assistant.group": { id: string };
    "assistant.recover": Record<string, never>;
    "assistant.step": { id: string; revision: number };
    "assistant.summarize": { conversationId: string; whatsapp?: boolean };
    /** The daily schedule sends no trigger (a daily run) */
    "assistant.index": { id: string; revision: number };
    "assistant.reindex": Record<string, never>;
    "assistant.fetch": { id: string };
    "assistant.refresh": Record<string, never>;
    "assistant.guides": { trigger?: "activation" | "startup" | "daily" | "manual" };
    "privacy.retention": Record<string, never>;
    "privacy.notice-changed": { mailingId: string };
    "privacy.consent-requests": { churchId: string; userId: string; batchId: string };
    "privacy.consent-recipient": { userId: string };
    "persons.unsent-invitations": { churchId: string; userId: string };
    "maintenance.cleanup": Record<string, never>;
    "webhook.deliver": { deliveryId: string };
    "notifications.dispatch": Record<string, never>;
    "notifications.reminders": Record<string, never>;
    /** `url`: a Consent link the e-mail carries, a credential kept only in the job, never stored with the delivery */
    "notification.deliver": { deliveryId: string; url?: string; whatsAppRetryOf?: string };
    "swaps.expire": Record<string, never>;
    "church-transfer.export": { exportId: string };
    "church-transfer.import": { importId: string };
};

export type JobName = keyof JobPayloads;

type JobDefinition<N extends JobName> = {
    queue: Omit<Queue, "name">;
    /** Jobs of this queue running at the same time in each process (default 1). Raise it for I/O-bound jobs, so one
     * slow call doesn't hold the whole queue */
    concurrency?: number;
    /** Cron (UTC) for recurring jobs */
    schedule?: string;
    /** Also queued once, with this payload, each time a worker starts (such as after an upgrade) */
    onStart?: JobPayloads[N];
    handler: () => Promise<(data: JobPayloads[N], jobId: string) => Promise<void>>;
};

export const jobDefinitions: { [N in JobName]: JobDefinition<N> } = {
    "assistant.index": {
        queue: { retryLimit: 4, retryDelay: 30, retryBackoff: true, expireInSeconds: 1800 },
        handler: async () => (await import("@/features/assistant/service")).indexSource,
    },
    "assistant.reindex": {
        // Waits out a model that may not run (local-only mode, an outage) with backoff; a confirmed switch keeps going.
        queue: { retryLimit: 20, retryDelay: 60, retryBackoff: true, expireInSeconds: 3600, policy: "stately" },
        handler: async () => (await import("@/features/assistant/service")).rebuildKnowledgeIndex,
    },
    "assistant.fetch": {
        queue: { retryLimit: 0, expireInSeconds: 120 },
        handler: async () => (await import("@/features/assistant/service")).fetchSource,
    },
    "assistant.refresh": {
        queue: { retryLimit: 0, expireInSeconds: 300 },
        schedule: "*/15 * * * *",
        handler: async () => (await import("@/features/assistant/service")).refreshDueSources,
    },
    "assistant.result": {
        queue: { retryLimit: 0, expireInSeconds: 90 },
        handler: async () => (await import("@/features/assistant/whatsapp")).deliverTask,
    },
    "assistant.private": {
        queue: { retryLimit: 2, retryDelay: 5, expireInSeconds: 900 },
        handler: async () => (await import("@/features/assistant/whatsapp")).processPrivateMessage,
    },
    "assistant.group": {
        queue: { retryLimit: 2, retryDelay: 5, expireInSeconds: 900 },
        handler: async () => (await import("@/features/assistant/whatsapp-groups")).processGroupMessage,
    },
    "assistant.recover": {
        queue: { retryLimit: 2, expireInSeconds: 60 },
        schedule: "*/5 * * * *",
        handler: async () => (await import("@/features/assistant/service")).recoverStalledTasks,
    },
    "assistant.step": {
        queue: { retryLimit: 4, retryDelay: 10, expireInSeconds: 900 },
        concurrency: 6,
        handler: async () => (await import("@/features/assistant/service")).runTaskStep,
    },
    "assistant.summarize": {
        queue: { retryLimit: 2, retryDelay: 60, expireInSeconds: 600 },
        concurrency: 2,
        handler: async () => (await import("@/features/assistant/service")).summarizeConversation,
    },
    "assistant.guides": {
        queue: { retryLimit: 1, retryDelay: 300, expireInSeconds: 900 },
        schedule: "17 3 * * *",
        onStart: { trigger: "startup" },
        handler: async () => (await import("@/features/assistant/guides")).syncGuides,
    },
    "privacy.notice-changed": {
        queue: { retryLimit: 6, retryDelay: 30, retryBackoff: true, expireInSeconds: 600 },
        handler: async () => (await import("@/features/privacy/service")).runNoticeChangeMailing,
    },
    "privacy.retention": {
        queue: { retryLimit: 2, expireInSeconds: 3600 },
        schedule: "0 4 * * *",
        handler: async () => (await import("@/features/privacy/service")).runRetention,
    },
    "privacy.consent-recipient": {
        queue: { retryLimit: 6, retryDelay: 30, retryBackoff: true, expireInSeconds: 600 },
        handler: async () => (await import("@/features/privacy/service")).runConsentRecipientRequests,
    },
    "privacy.consent-requests": {
        queue: { retryLimit: 6, retryDelay: 30, retryBackoff: true, expireInSeconds: 600 },
        handler: async () => (await import("@/features/privacy/service")).runConsentRequests,
    },
    "persons.unsent-invitations": {
        queue: { retryLimit: 6, retryDelay: 30, retryBackoff: true, expireInSeconds: 600 },
        handler: async () => (await import("@/features/persons/unsent-invitations")).runUnsentInvitations,
    },
    "email.send": {
        // Provider hiccups are common: retry with exponential backoff (30s, 60s, 2min...)
        queue: { retryLimit: 6, retryDelay: 30, retryBackoff: true, expireInSeconds: 60 },
        concurrency: 5,
        handler: async () => (await import("@/lib/email")).sendEmail,
    },
    "webhook.deliver": {
        // 7 retries with backoff (30s ... ~32min): WEBHOOK_MAX_ATTEMPTS = 8 in src/lib/webhooks
        queue: { retryLimit: 7, retryDelay: 30, retryBackoff: true, expireInSeconds: 60 },
        // Each attempt may wait up to 10s for a slow receiver: never let one endpoint hold the others
        concurrency: 10,
        handler: async () => (await import("@/lib/webhooks")).deliverWebhook,
    },
    "notifications.dispatch": {
        // Every minute: Notifications whose quiet window has passed go out within a minute of it
        queue: { retryLimit: 2, expireInSeconds: 300 },
        schedule: "* * * * *",
        handler: async () => {
            const { runDueNotifications } = await import("@/features/notifications/service");
            return async () => void (await runDueNotifications());
        },
    },
    "notifications.reminders": {
        // Every minute: reminders go out within a minute of falling due (a run that missed one catches it up for 30 min)
        queue: { retryLimit: 2, expireInSeconds: 300 },
        schedule: "* * * * *",
        handler: async () => {
            const { runDueReminders } = await import("@/features/notifications/reminders");
            return async () => void (await runDueReminders());
        },
    },
    "notification.deliver": {
        // MAX_DELIVERY_ATTEMPTS attempts with backoff; the last one records the delivery as failed
        queue: { retryLimit: MAX_DELIVERY_ATTEMPTS - 1, retryDelay: 30, retryBackoff: true, expireInSeconds: 60 },
        concurrency: 5,
        handler: async () => {
            const { deliverNotification } = await import("@/features/notifications/service");
            return async (data) => void (await deliverNotification(data));
        },
    },
    "swaps.expire": {
        // Every 5 minutes: Pending Swaps and Handovers whose Service has started expire quietly (including in deactivated Churches)
        queue: { retryLimit: 2, expireInSeconds: 300 },
        schedule: "*/5 * * * *",
        handler: async () => {
            const { expireStartedSwaps } = await import("@/features/swaps/service");
            return async () => void (await expireStartedSwaps());
        },
    },
    "church-transfer.export": {
        // A failed export is recorded as failed and asked for again: a retry is only for a process that died midway
        queue: { retryLimit: 2, retryDelay: 30, expireInSeconds: 3600 },
        handler: async () => (await import("@/features/church-transfer/service")).runChurchExport,
    },
    "church-transfer.import": {
        // As the export: what goes wrong is recorded, and a retry is only for a process that died midway
        queue: { retryLimit: 2, retryDelay: 30, expireInSeconds: 3600 },
        handler: async () => (await import("@/features/church-transfer/church-import")).runChurchImport,
    },
    "maintenance.cleanup": {
        queue: { retryLimit: 2, expireInSeconds: 600 },
        schedule: "15 3 * * *", // daily, 03:15 UTC
        handler: async () => (await import("./maintenance")).cleanup,
    },
};
