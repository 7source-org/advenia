import type { useTranslations } from "next-intl";
import { z } from "zod";
import { assignmentStatusSchema, conflictSchema } from "@/features/schedules/schemas";
import { serviceChurchParams, serviceSchema } from "@/features/services/schemas";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";
import { SWAP_REASON_MAX_LENGTH } from "./constants";

export * from "./constants";

// Contract of the swaps feature: Swap (trading two Assignments) and Handover (passing one Assignment to another Person
// of the Ministry) requests (GLOSSARY.md).

type Validation = ReturnType<typeof useTranslations<"Validation">>;

export const SWAP_KINDS = ["swap", "handover"] as const;
export type SwapKind = (typeof SWAP_KINDS)[number];
export const swapKindSchema = z.enum(SWAP_KINDS);

export const SWAP_STATUSES = ["pending", "accepted", "refused", "withdrawn", "void"] as const;
export type SwapStatus = (typeof SWAP_STATUSES)[number];
export const swapStatusSchema = z.enum(SWAP_STATUSES);

export const SWAP_VOID_REASONS = [
    "assignmentRemoved",
    "positionChanged",
    "assignmentDeclined",
    "scheduleRemoved",
    "serviceCancelled",
    "serviceRescheduled",
    "serviceStarted",
    "ministryDeleted",
    "positionAlreadyFilled",
    "participantUnavailable",
] as const;
export type SwapVoidReason = (typeof SWAP_VOID_REASONS)[number];
export const swapVoidReasonSchema = z.enum(SWAP_VOID_REASONS);

export const SWAP_STATUS_FILTERS = ["all", "pending", "history", "accepted", "refused", "withdrawn", "void"] as const;
export type SwapStatusFilter = (typeof SWAP_STATUS_FILTERS)[number];

export const SWAP_SCOPES = ["mine", "ministry", "church"] as const;
export type SwapScope = (typeof SWAP_SCOPES)[number];
export const swapScopeSchema = z.enum(SWAP_SCOPES);

export const SWAP_OPTION_BLOCKERS = [
    "assignmentDeclined",
    "serviceCancelled",
    "serviceStarted",
    "serviceTimePending",
    "alreadyPending",
] as const;
export type SwapOptionBlocker = (typeof SWAP_OPTION_BLOCKERS)[number];
export const swapOptionBlockerSchema = z.enum(SWAP_OPTION_BLOCKERS);

export const SWAP_ACCEPT_BLOCKERS = ["serviceTimePending", "serviceStarted", "churchInactive"] as const;
export type SwapAcceptBlocker = (typeof SWAP_ACCEPT_BLOCKERS)[number];
export const swapAcceptBlockerSchema = z.enum(SWAP_ACCEPT_BLOCKERS);

export const swapChurchParams = serviceChurchParams;
export const swapParams = swapChurchParams.extend({ swapId: z.uuid() });

export const listSwapsQuery = paginationQuery.extend({
    status: z.enum(SWAP_STATUS_FILTERS).default("all"),
    scope: swapScopeSchema.default("mine"),
    ministryId: z.uuid().optional(),
});
export type ListSwapsQuery = z.infer<typeof listSwapsQuery>;

export const swapOptionsQuery = z.object({
    assignmentId: z.uuid(),
});
export type SwapOptionsQuery = z.infer<typeof swapOptionsQuery>;

const swapPartySchema = z.object({
    personId: z.uuid(),
    name: z.string(),
    photo: z.string().nullable(),
});
export type SwapParty = z.infer<typeof swapPartySchema>;

const swapServiceSummarySchema = serviceSchema.pick({
    id: true,
    name: true,
    localDate: true,
    startTime: true,
    endTime: true,
    endsNextDay: true,
    timeZone: true,
    status: true,
    timeStatus: true,
    hasStarted: true,
});

export const swapAssignmentSnapshotSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    positionId: z.string(),
    positionName: z.string().nullable(),
    status: assignmentStatusSchema,
    service: swapServiceSummarySchema,
});
export type SwapAssignmentSnapshot = z.infer<typeof swapAssignmentSnapshotSchema>;

const swapMinistrySchema = z.object({
    ministryId: z.uuid(),
    name: z.string(),
});

export const swapRoleSchema = z.enum(["requester", "recipient"]);
export type SwapRole = z.infer<typeof swapRoleSchema>;

export const swapRequestSchema = z
    .object({
        id: z.uuid(),
        kind: swapKindSchema,
        status: swapStatusSchema,
        voidReason: swapVoidReasonSchema.nullable(),
        ministry: swapMinistrySchema,
        requester: swapPartySchema.nullable(),
        recipient: swapPartySchema.nullable(),
        requesterAwaitingConsent: z.boolean(),
        recipientAwaitingConsent: z.boolean(),
        requesterAssignment: swapAssignmentSnapshotSchema,
        targetAssignment: swapAssignmentSnapshotSchema.nullable(),
        resultRequesterAssignmentId: z.uuid().nullable(),
        resultRecipientAssignmentId: z.uuid().nullable(),
        reason: z
            .string()
            .nullable()
            .optional()
            .meta({ description: "Optional requester note (up to 200 characters); omitted for readers who may not see it" }),
        role: swapRoleSchema.nullable(),
        canAccept: z.boolean(),
        canRefuse: z.boolean(),
        canWithdraw: z.boolean(),
        acceptBlocker: swapAcceptBlockerSchema.nullable(),
        createdAt: z.date(),
        resolvedAt: z.date().nullable(),
        updatedAt: z.date(),
    })
    .meta({ id: "SwapRequest" });
export type SwapRequest = z.infer<typeof swapRequestSchema>;

export const swapRequestDetailSchema = swapRequestSchema
    .extend({
        conflicts: z.array(conflictSchema).optional().meta({
            description:
                "Present only for the recipient of a Pending request: their own incoming Conflicts (excluding their outgoing Swap Assignment)",
        }),
    })
    .meta({ id: "SwapRequestDetail" });
export type SwapRequestDetail = z.infer<typeof swapRequestDetailSchema>;

export const swapListSchema = paginatedSchema(swapRequestSchema)
    .extend({
        pendingReceivedCount: z.number().int().nonnegative(),
        oversightMinistries: z.array(swapMinistrySchema).meta({
            description:
                "Ministries the caller may filter in leadership oversight (empty for ordinary participants; includes logically deleted Ministries with historical Swaps for Church and Instance administrators)",
        }),
    })
    .meta({ id: "SwapList" });
export type SwapList = z.infer<typeof swapListSchema>;

export const swapTargetOptionSchema = z.object({
    assignmentId: z.uuid(),
    scheduleId: z.uuid(),
    publishedAt: z.date(),
    positionId: z.string(),
    positionName: z.string().nullable(),
    status: assignmentStatusSchema,
    person: swapPartySchema,
    service: swapServiceSummarySchema,
    conflicts: z.array(conflictSchema).meta({
        description: "The requester's own incoming Conflicts for this target Service, excluding the outgoing Assignment",
    }),
});
export type SwapTargetOption = z.infer<typeof swapTargetOptionSchema>;

export const handoverRecipientOptionSchema = z.object({
    personId: z.uuid(),
    name: z.string(),
    photo: z.string().nullable(),
});
export type HandoverRecipientOption = z.infer<typeof handoverRecipientOptionSchema>;

export const swapOptionsSchema = z
    .object({
        assignment: swapAssignmentSnapshotSchema.extend({
            publishedAt: z.date(),
            ministry: swapMinistrySchema,
        }),
        blocker: swapOptionBlockerSchema.nullable(),
        pendingSwapId: z.uuid().nullable(),
        swapTargets: z.array(swapTargetOptionSchema),
        handoverRecipients: z.array(handoverRecipientOptionSchema),
    })
    .meta({ id: "SwapOptions" });
export type SwapOptions = z.infer<typeof swapOptionsSchema>;

const reasonField = (t: Validation) =>
    z
        .string()
        .trim()
        .max(SWAP_REASON_MAX_LENGTH, t("maxLength", { max: SWAP_REASON_MAX_LENGTH }))
        .nullable()
        .optional()
        .transform((value) => value || null);

export const createSwapSchema = (t: Validation) =>
    z.discriminatedUnion("kind", [
        z.object({
            kind: z.literal("swap"),
            requesterAssignmentId: z.uuid(),
            requesterSchedulePublishedAt: z.iso.datetime(),
            targetAssignmentId: z.uuid(),
            targetSchedulePublishedAt: z.iso.datetime(),
            reason: reasonField(t),
        }),
        z.object({
            kind: z.literal("handover"),
            requesterAssignmentId: z.uuid(),
            requesterSchedulePublishedAt: z.iso.datetime(),
            recipientPersonId: z.uuid(),
            reason: reasonField(t),
        }),
    ]);
export type CreateSwapInput = z.infer<ReturnType<typeof createSwapSchema>>;
