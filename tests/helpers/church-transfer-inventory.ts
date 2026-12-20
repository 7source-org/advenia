// What a Church export file carries, table by table: read by the export's column test
// (`src/features/church-transfer/service.db.test.ts`, against a real export) and by the architecture test, which fails
// in `npm run check:fix` as soon as a Prisma model is neither exported nor listed as staying on the Instance.

/** Entity → its table, and the columns that stay behind: where the row belongs, internals, login data. */
export const exportedTables: Record<string, [table: string, leftOut: string[]]> = {
    church: [
        "church",
        [
            ...["active", "assistant", "whatsappProvider", "evolutionConnected", "whatsappIncidentAt"],
            ...["importedAt", "importActivatedAt", "deletedAt"],
        ],
    ],
    persons: ["person", ["userId", "photoKey"]],
    links: [
        "link",
        [
            // A different Instance can process data through different providers. Require fresh acceptance there.
            ...["assistantAcceptedAt", "assistantOptOut", "assistantPreferences", "assistantBlockedUntil"],
            ...["churchId", "consentNonce", "consentManageNonce", "consentBatchId", "lastUsedAt", "retentionWarnedAt"],
            ...["retentionWarningId", "retentionWarningQueuedAt", "retentionWarningRecipients", "retentionWarningPending"],
        ],
    ],
    whatsAppAuthorizations: ["whatsAppAuthorization", []],
    ministries: ["ministry", ["churchId"]],
    ministryLeaders: ["ministryLeader", []],
    ministryPeople: ["ministryPerson", []],
    positions: ["position", []],
    ministryPersonPositions: ["ministryPersonPosition", []],
    serviceSeries: ["serviceSeries", ["churchId"]],
    serviceSeriesRevisions: ["serviceSeriesRevision", []],
    serviceSeriesPauses: ["serviceSeriesPause", []],
    serviceSeriesPositions: ["serviceSeriesPosition", []],
    services: ["service", ["churchId"]],
    servicePositions: ["servicePosition", []],
    schedules: ["schedule", []],
    assignments: ["assignment", []],
    swapRequests: ["swapRequest", ["churchId"]],
    unavailabilities: ["unavailability", ["personId"]],
    privacyNoticeDraft: ["privacyNoticeDraft", ["churchId"]],
    privacyNoticeVersions: ["privacyNoticeVersion", ["churchId"]],
    invitations: ["invitation", ["churchId", "tokenHash"]],
    auditLog: ["auditLog", ["churchId", "imported"]],
};
/** Tables that never leave the Instance: logins, the platform, Notifications, links, mailings, integrations. */
export const neverExported = [
    ...["user", "session", "account", "verification", "rateLimit", "apikey", "twoFactor", "_prisma_migrations"],
    ...[
        "rateLimiterFlexible",
        "idempotencyKey",
        "upload",
        "churchExport",
        "churchImport",
        "assistantInstance",
        // Private conversations stay on the Instance whose providers processed them.
        "assistantInbound",
        "assistantThread",
        "assistantConversation",
        "assistantMessage",
        "assistantSummary",
        "assistantConfirmation",
        "assistantTask",
        // A pause for repeated unrelated requests, and its count, belong to this Instance's assistant.
        "assistantStrike",
        // Usage, costs and budget alerts were charged by this Instance's providers, at its rates.
        "assistantUsage",
        "assistantBudgetState",
        // Registered groups name groups of this Instance's EvolutionAPI connection, which the file never carries.
        "assistantGroup",
        // The official documentation cache is the Instance's copy of public guides, rebuilt on the destination.
        "assistantGuide",
        "assistantGuideSync",
        // Church knowledge is not carried by the file yet: its documents live in this Instance's storage and its
        // vectors belong to this Instance's embedding model. The destination enables and fills it again.
        "knowledgeCategory",
        "knowledgeSource",
        "knowledgeChunk",
        // Delegations name this Instance's Links of categories the file does not carry.
        "knowledgeDelegate",
        "evolutionSettings",
        "metaSettings",
        "metaTemplate",
    ],
    ...["webhookEndpoint", "webhookDelivery", "privacyNoticeMailing", "responseLink", "communicatedAssignment", "sentReminder"],
    ...["pendingNotification", "notification", "notificationDelivery", "notificationAssignmentState"],
    ...["evolutionDeliveryAttempt", "metaDeliveryAttempt", "evolutionDeliveryReceipt"],
    ...["resendSubmission", "resendWebhookEvent"],
];
