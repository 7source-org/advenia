import type { useTranslations } from "next-intl";
import { z } from "zod";
import { ministryAppearanceSchema } from "@/features/ministries/schemas";
import { coverageTargetSchema, listServicesQuery, serviceParams, serviceSummarySchema } from "@/features/services/schemas";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";

export const scheduleParams = serviceParams.extend({ ministryId: z.uuid() });
export const scheduleKeySchema = scheduleParams.omit({ id: true });
export type ScheduleKey = z.infer<typeof scheduleKeySchema>;

export const listSchedulesQuery = listServicesQuery.extend({ ministryId: z.uuid().optional() });
export type ListSchedulesQuery = z.infer<typeof listSchedulesQuery>;

export const saveCoverageSchema = (t: ReturnType<typeof useTranslations<"Validation">>) =>
    z.object({
        positionId: z.string().trim().min(1, t("servicePlanPositionRequired")),
        targetOverride: coverageTargetSchema(t).nullable(),
    });
export type SaveCoverageInput = z.infer<ReturnType<typeof saveCoverageSchema>>;

export const targetOverridesSchema = z.record(z.string(), z.number().int().positive());

const schedulePersonSchema = z.object({
    personId: z.uuid(),
    name: z.string(),
    email: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
    photo: z.string().nullable(),
});

/**
 * A Conflict on an Assignment or a candidate (GLOSSARY.md): the person is unavailable then, or already assigned in an
 * overlapping Service of the same Church. Warns, never blocks; the period and reason stay on the Unavailability
 * resource, under its permissions.
 */
export const conflictSchema = z
    .discriminatedUnion("kind", [
        z.object({ kind: z.literal("unavailable"), unavailabilityId: z.uuid() }),
        z
            .object({
                kind: z.literal("assigned"),
                assignmentId: z.uuid(),
                ministryId: z.uuid(),
                ministryName: z.string(),
                serviceId: z.uuid(),
                serviceName: z.string(),
            })
            .meta({
                description: "Another Assignment of the person in an overlapping Service: its Ministry and Service, never its Position",
            }),
    ])
    .meta({ id: "Conflict" });
export type Conflict = z.infer<typeof conflictSchema>;

const conflictsSchema = z.array(conflictSchema).optional().meta({
    description:
        "Present only for readers who may see the mark (the Schedule's managers and the Instance administrator), omitted for everyone else; empty when there is none",
});

export const scheduleCandidatesQuery = paginationQuery.extend({
    search: z.string().trim().max(200).optional(),
    /** Optional Position id of this Ministry: prioritizes qualified Ministry people ahead of other Ministry people */
    positionId: z.string().trim().min(1).optional(),
});
export type ScheduleCandidatesQuery = z.infer<typeof scheduleCandidatesQuery>;
export const CANDIDATE_STATES = ["available", "unavailable", "assigned"] as const;
export const scheduleCandidatesSchema = paginatedSchema(
    schedulePersonSchema.extend({
        serving: z.boolean(),
        state: z.enum(CANDIDATE_STATES).meta({
            description:
                "The person's state for this Service (`unavailable` when both apply; `conflicts` lists every one): `available` people come first, then those serving, then by name",
        }),
        /** Why they are not available: the same Conflicts an Assignment carries */
        conflicts: z.array(conflictSchema),
    }),
);
export type ScheduleCandidates = z.infer<typeof scheduleCandidatesSchema>;

const assignmentPositionSchema = (t: ReturnType<typeof useTranslations<"Validation">>) =>
    z.object({ positionId: z.string().trim().min(1, t("servicePlanPositionRequired")) });
export const moveAssignmentSchema = assignmentPositionSchema;
export const addAssignmentSchema = (t: ReturnType<typeof useTranslations<"Validation">>) =>
    assignmentPositionSchema(t).extend({ personId: z.uuid() });
export type MoveAssignmentInput = z.infer<ReturnType<typeof moveAssignmentSchema>>;
export type AddAssignmentInput = z.infer<ReturnType<typeof addAssignmentSchema>>;
export const scheduleAssignmentParams = scheduleParams.extend({ assignmentId: z.uuid() });

export const assignmentStatusSchema = z.enum(["draft", "pending", "confirmed", "declined"]);
export type AssignmentStatus = z.infer<typeof assignmentStatusSchema>;

export const assignmentResponseSchema = z.enum(["confirm", "decline"]);
export type AssignmentResponse = z.infer<typeof assignmentResponseSchema>;
export const respondToAssignmentSchema = z.object({ response: assignmentResponseSchema, publishedAt: z.iso.datetime().optional() });
export type RespondToAssignmentInput = z.infer<typeof respondToAssignmentSchema>;

/** Several of the caller's own Assignments to decline, each with the publication the person read. */
export const declineAssignmentsSchema = z.object({
    assignments: z
        .array(z.object({ id: z.uuid(), publishedAt: z.iso.datetime() }))
        .min(1)
        .max(500),
});
export type DeclineAssignmentsInput = z.infer<typeof declineAssignmentsSchema>;

export const declinedAssignmentsSchema = z
    .object({
        declined: z.array(z.uuid()).meta({ description: "Declined now, or already declined" }),
        failed: z
            .array(z.object({ id: z.uuid(), code: z.string(), message: z.string() }))
            .meta({ description: "Those that stay as they were, each with the error `respond` would answer" }),
    })
    .meta({ id: "DeclinedAssignments" });
export type DeclinedAssignments = z.infer<typeof declinedAssignmentsSchema>;

const localDateValue = z.iso.date();

export const pendingSwapSummarySchema = z
    .object({
        id: z.uuid(),
        kind: z.enum(["swap", "handover"]),
        role: z.enum(["requester", "recipient"]).nullable(),
    })
    .meta({ id: "PendingSwapSummary" });
export type PendingSwapSummary = z.infer<typeof pendingSwapSummarySchema>;

export const swapInitiationBlockerSchema = z.enum(["serviceTimePending", "serviceStarted"]);
export type SwapInitiationBlocker = z.infer<typeof swapInitiationBlockerSchema>;

const scheduleAssignmentSchema = z.object({
    id: z.uuid(),
    status: assignmentStatusSchema,
    respondedAt: z.date().nullable(),
    person: schedulePersonSchema.nullable(),
    awaitingConsent: z.boolean(),
    isMine: z.boolean(),
    canManage: z.boolean(),
    canConfirm: z.boolean(),
    canDecline: z.boolean(),
    canInitiateSwap: z.boolean(),
    proposeSwapAssignmentId: z.uuid().nullable().optional().meta({
        description:
            "On a published Schedule, the caller's first eligible Assignment id in this Ministry that can legally Swap with this colleague Assignment (null when none can; omitted on Drafts or when the caller cannot initiate Swaps)",
    }),
    overdue: z.boolean(),
    /**
     * Its latest Notification reached its Person on no delivery channel (no e-mail, or every attempt failed): shown to
     * its Ministry leaders, the Church administrators and the Instance administrator; cleared once a later one is sent
     */
    notNotified: z.boolean(),
    /** The caller may resend its Notification now (`POST .../assignments/{assignmentId}/resend`) */
    canResend: z.boolean(),
    conflicts: conflictsSchema,
    pendingSwap: pendingSwapSummarySchema.nullable().optional().meta({
        description:
            "Summary of an open Pending Swap or Handover involving this Assignment: present only for authorized viewers (the two parties, leaders of that Ministry, Church administrators and Instance administrator), omitted for everyone else",
    }),
});

/** One Assignment in Conflict, as the publish previews list them (to the Schedule's managers). */
export const scheduleConflictSchema = z
    .object({
        assignmentId: z.uuid(),
        positionId: z.string(),
        /** The Position's name in the Schedule (null: the Ministry's implicit Position) */
        positionName: z.string().nullable(),
        person: schedulePersonSchema.nullable(),
        conflicts: z.array(conflictSchema).min(1),
    })
    .meta({ id: "ScheduleConflict" });

export type ScheduleConflict = z.infer<typeof scheduleConflictSchema>;

const scheduleConflictsSchema = z.array(scheduleConflictSchema).meta({
    description: "The Assignments in Conflict (warnings that never block publication)",
});

const ministrySchema = z.object({ ministryId: z.uuid(), name: z.string() });
export const scheduleStatusSchema = z.enum(["absent", "draft", "published"]);
export type ScheduleStatus = z.infer<typeof scheduleStatusSchema>;

export const PUBLISH_BLOCKERS = [
    "serviceStarted",
    "serviceCancelled",
    "serviceTimePending",
    "planNeedsReview",
    "unresolvedAssignments",
    "noAssignments",
] as const;
export const publishBlockerSchema = z.enum(PUBLISH_BLOCKERS);
export type PublishBlocker = z.infer<typeof publishBlockerSchema>;

export const publishedPositionsSchema = z.array(
    z.object({
        positionId: z.string(),
        name: z.string().nullable(),
        target: z.number().int().positive(),
    }),
);

/** Resolves the communicated Position name from a published Schedule's frozen Position snapshot (null: implicit). */
export function communicatedPositionName(publishedPositions: unknown, positionId: string): string | null {
    const communicated = publishedPositionsSchema.parse(publishedPositions);
    return communicated.find((entry) => entry.positionId === positionId)?.name ?? null;
}

const monthValue = listServicesQuery.shape.month.unwrap();

export const scheduleMonthSchema = paginatedSchema(
    z.object({
        service: serviceSummarySchema,
        ministries: z.array(
            ministrySchema.extend({
                status: scheduleStatusSchema,
                conflictCount: z.number().int().nonnegative().optional().meta({
                    description: "The Conflicts in this Ministry's Schedule at the Service: only for readers who manage the Ministry",
                }),
            }),
        ),
    }),
).extend({ month: monthValue, ministries: z.array(ministrySchema.extend({ canManage: z.boolean() })) });
export type ScheduleMonth = z.infer<typeof scheduleMonthSchema>;

export const monthPublishPreviewQuery = z.object({
    month: monthValue,
    ministryId: z.uuid(),
});
export type MonthPublishPreviewQuery = z.infer<typeof monthPublishPreviewQuery>;

export const monthPublishSelectionItemSchema = z.object({
    scheduleId: z.uuid(),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});

export const publishMonthSchema = (t: ReturnType<typeof useTranslations<"Validation">>) =>
    z.object({
        month: monthValue,
        ministryId: z.uuid(),
        selection: z
            .array(monthPublishSelectionItemSchema)
            .min(1)
            .max(100)
            .refine((items) => new Set(items.map(({ scheduleId }) => scheduleId)).size === items.length, {
                message: t("scheduleSelectionDuplicate"),
            }),
    });
export type PublishMonthInput = z.infer<ReturnType<typeof publishMonthSchema>>;

export const monthPublishPreviewSchema = z.object({
    month: monthValue,
    ministry: ministrySchema,
    ready: z.array(
        z.object({
            scheduleId: z.uuid(),
            serviceId: z.uuid(),
            fingerprint: z.string(),
            service: serviceSummarySchema,
            assignmentCount: z.number().int().nonnegative(),
            vacancies: z.number().int().nonnegative(),
            excess: z.number().int().nonnegative(),
            confirmationDeadline: localDateValue.nullable(),
            conflicts: scheduleConflictsSchema,
        }),
    ),
    blocked: z.array(
        z.object({
            scheduleId: z.uuid(),
            serviceId: z.uuid(),
            service: serviceSummarySchema,
            blockers: z.array(publishBlockerSchema),
        }),
    ),
});
export type MonthPublishPreview = z.infer<typeof monthPublishPreviewSchema>;

export const monthPublishResultSchema = z.object({
    month: monthValue,
    ministry: ministrySchema,
    published: z.array(
        z.object({
            scheduleId: z.uuid(),
            serviceId: z.uuid(),
            publishedAt: z.date(),
            confirmationDeadline: localDateValue.nullable(),
            service: serviceSummarySchema,
        }),
    ),
});
export type MonthPublishResult = z.infer<typeof monthPublishResultSchema>;

export const scheduleSchema = z.object({
    id: z.uuid().nullable(),
    status: scheduleStatusSchema,
    publishedAt: z.date().nullable(),
    confirmationDeadline: localDateValue.nullable(),
    canEdit: z.boolean(),
    canEditCoverage: z.boolean(),
    canAutoFill: z.boolean(),
    canPublish: z.boolean(),
    publishBlockers: z.array(publishBlockerSchema),
    service: serviceSummarySchema,
    ministry: ministrySchema,
    updatedAt: z.date(),
    canDiscard: z.boolean(),
    canRemove: z.boolean(),
    planNeedsReview: z.boolean(),
    /** The one-Schedule publish preview's list: present only for readers who may see the marks */
    conflicts: scheduleConflictsSchema.optional(),
    unresolvedAssignments: z.array(
        z.object({
            positionId: z.string(),
            name: z.string().nullable(),
            assignments: z.array(scheduleAssignmentSchema),
        }),
    ),
    positions: z.array(
        z.object({
            positionId: z.string(),
            name: z.string().nullable(),
            needsReview: z.boolean(),
            canAssign: z.boolean(),
            target: z.number().int(),
            targetOverride: z.number().int().nullable(),
            assignments: z.array(scheduleAssignmentSchema),
            vacancies: z.number().int().nonnegative(),
            excess: z.number().int().nonnegative(),
        }),
    ),
});
export type Schedule = z.infer<typeof scheduleSchema>;

export const myAssignmentsQuery = paginationQuery;
export type MyAssignmentsQuery = z.infer<typeof myAssignmentsQuery>;

export const urgencyBadgeSchema = z.enum(["today", "tomorrow", "inTwoDays"]);
export type UrgencyBadge = z.infer<typeof urgencyBadgeSchema>;

export const myAssignmentSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    publishedAt: z.date(),
    positionId: z.string(),
    positionName: z.string().nullable(),
    status: assignmentStatusSchema,
    respondedAt: z.date().nullable(),
    confirmationDeadline: localDateValue.nullable(),
    urgencyBadge: urgencyBadgeSchema.nullable().meta({
        description:
            "Server-computed urgency badge in the Service's local time zone (`today`, `tomorrow`, `inTwoDays`) for Pending/Confirmed Assignments on non-cancelled Services; null on Declined Assignments, cancelled Services, or Services further out",
    }),
    needsResponse: z.boolean(),
    canConfirm: z.boolean(),
    canDecline: z.boolean(),
    canInitiateSwap: z.boolean(),
    swapBlocker: swapInitiationBlockerSchema.nullable().meta({
        description: "Why Swaps and Handovers are temporarily blocked for this Assignment (null when open or not applicable)",
    }),
    service: serviceSummarySchema,
    ministry: ministryAppearanceSchema,
    conflicts: z.array(conflictSchema).meta({
        description:
            "The person's own Conflicts: their Unavailabilities holding in this Church and their other published Assignments (never another Ministry's Draft)",
    }),
    pendingSwap: pendingSwapSummarySchema.nullable().meta({
        description: "Summary of an open Pending Swap or Handover involving this Assignment, or null when none exists",
    }),
});
export type MyAssignment = z.infer<typeof myAssignmentSchema>;

export const myAssignmentsSchema = paginatedSchema(myAssignmentSchema).extend({
    pendingCount: z.number().int().nonnegative(),
});
export type MyAssignments = z.infer<typeof myAssignmentsSchema>;

/**
 * One place filled on a Unified or a Monthly Schedule: names only, never how the person responded. `person` is null for
 * someone awaiting a Consent the Church requires whose name the reader may not see, and for a removed person.
 */
const sheetPersonSchema = z
    .object({
        person: z.object({ personId: z.uuid(), name: z.string() }).nullable(),
        awaitingConsent: z.boolean().meta({
            description: "Awaiting a Consent the Church requires: `person` is null unless the reader sees their name on that Schedule",
        }),
        removed: z.boolean().meta({ description: "The person was removed from the Church since: `person` is null" }),
    })
    .meta({ id: "SheetPerson" });
export type SheetPerson = z.infer<typeof sheetPersonSchema>;

/** A Position of a Unified or a Monthly Schedule, as communicated at publication. */
export const sheetPositionSchema = z
    .object({
        positionId: z.string(),
        name: z.string().nullable().meta({
            description: "The name it was published with; null: the implicit Position, unnamed when alone and General beside others",
        }),
        people: z.array(sheetPersonSchema),
        vacancies: z.number().int().nonnegative(),
    })
    .meta({ id: "SheetPosition" });
export type SheetPosition = z.infer<typeof sheetPositionSchema>;

export const unifiedScheduleSchema = z
    .object({
        service: serviceSummarySchema,
        ministries: z.array(ministrySchema.extend({ positions: z.array(sheetPositionSchema) })),
        unpublished: z.array(ministrySchema).meta({
            description: "The Ministries the Service expects that have no Published Schedule: filled only for those who may print",
        }),
        canPrint: z.boolean().meta({ description: "Whether the reader may generate this Service's sheet (never for a cancelled Service)" }),
    })
    .meta({ id: "UnifiedSchedule" });
export type UnifiedSchedule = z.infer<typeof unifiedScheduleSchema>;

export const monthlyScheduleQuery = z.object({ month: monthValue, ministryId: z.uuid() });
export type MonthlyScheduleQuery = z.infer<typeof monthlyScheduleQuery>;

export const monthlyScheduleSchema = z
    .object({
        month: monthValue,
        ministry: ministrySchema,
        services: z.array(z.object({ service: serviceSummarySchema, positions: z.array(sheetPositionSchema) })).meta({
            description:
                "The month's Services with a Published Schedule of the Ministry, by local date and start time, cancelled ones left out",
        }),
        unpublished: z.array(serviceSummarySchema).meta({
            description: "The month's Services that expect the Ministry and have no Published Schedule of it, cancelled ones left out",
        }),
    })
    .meta({ id: "MonthlySchedule" });
export type MonthlySchedule = z.infer<typeof monthlyScheduleSchema>;

/** A month's sheets: one Ministry's or, with none, the whole month's. */
export const monthSheetsQuery = monthlyScheduleQuery.partial({ ministryId: true });
export type MonthSheetsQuery = z.infer<typeof monthSheetsQuery>;
export const sheetMonthQuery = monthSheetsQuery.pick({ month: true });

/** What to know before printing a month's sheets: the Services on them, and who has not published at which. */
export const monthSheetsPreviewSchema = z.object({
    published: z.array(serviceSummarySchema),
    unpublished: z.array(z.object({ service: serviceSummarySchema, ministries: z.array(ministrySchema) })),
});
export type MonthSheetsPreview = z.infer<typeof monthSheetsPreviewSchema>;

export const AUTO_FILL_SKIP_REASONS = [
    "alreadyPublished",
    "serviceStarted",
    "serviceCancelled",
    "serviceTimePending",
    "positionNeedsReview",
] as const;
export const autoFillSkipReasonSchema = z.enum(AUTO_FILL_SKIP_REASONS);
export type AutoFillSkipReason = z.infer<typeof autoFillSkipReasonSchema>;

export const AUTO_FILL_UNFILLED_REASONS = ["noQualifiedPeople", "allUnavailable", "allAssignedElsewhere", "noAvailableCandidates"] as const;
export const autoFillUnfilledReasonSchema = z.enum(AUTO_FILL_UNFILLED_REASONS);
export type AutoFillUnfilledReason = z.infer<typeof autoFillUnfilledReasonSchema>;

export const autoFillVariantSchema = z.number().int().min(0).max(1_000_000);
export const autoFillFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const singleAutoFillPreviewQuery = z.object({
    variant: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
export type SingleAutoFillPreviewQuery = z.infer<typeof singleAutoFillPreviewQuery>;

export const applySingleAutoFillSchema = z.object({
    variant: autoFillVariantSchema.default(0),
    fingerprint: autoFillFingerprintSchema,
});
export type ApplySingleAutoFillInput = z.infer<typeof applySingleAutoFillSchema>;

export const monthAutoFillPreviewQuery = z.object({
    month: monthValue,
    ministryId: z.uuid().optional(),
    variant: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
export type MonthAutoFillPreviewQuery = z.infer<typeof monthAutoFillPreviewQuery>;

export const applyMonthAutoFillSchema = z.object({
    month: monthValue,
    ministryId: z.uuid().optional(),
    variant: autoFillVariantSchema.default(0),
    fingerprint: autoFillFingerprintSchema,
});
export type ApplyMonthAutoFillInput = z.infer<typeof applyMonthAutoFillSchema>;

export const autoFillProposalItemSchema = z
    .object({
        positionId: z.string(),
        positionName: z.string().nullable(),
        personId: z.uuid(),
        personName: z.string(),
        awaitingConsent: z.boolean(),
        sameDayWarning: z.boolean(),
    })
    .meta({ id: "AutoFillProposalItem" });
export type AutoFillProposalItem = z.infer<typeof autoFillProposalItemSchema>;

export const autoFillProposalGroupSchema = z
    .object({
        service: serviceSummarySchema,
        ministry: ministrySchema,
        assignments: z.array(autoFillProposalItemSchema),
    })
    .meta({ id: "AutoFillProposalGroup" });
export type AutoFillProposalGroup = z.infer<typeof autoFillProposalGroupSchema>;

export const autoFillUnfilledSchema = z
    .object({
        serviceId: z.uuid(),
        service: serviceSummarySchema,
        ministryId: z.uuid(),
        ministryName: z.string(),
        positionId: z.string(),
        positionName: z.string().nullable(),
        count: z.number().int().positive(),
        reason: autoFillUnfilledReasonSchema,
    })
    .meta({ id: "AutoFillUnfilled" });
export type AutoFillUnfilled = z.infer<typeof autoFillUnfilledSchema>;

export const autoFillSkippedSchema = z
    .object({
        serviceId: z.uuid(),
        service: serviceSummarySchema,
        ministryId: z.uuid(),
        ministryName: z.string(),
        positionId: z.string().nullable(),
        positionName: z.string().nullable(),
        reason: autoFillSkipReasonSchema,
    })
    .meta({ id: "AutoFillSkipped" });
export type AutoFillSkipped = z.infer<typeof autoFillSkippedSchema>;

export const autoFillPreviewSchema = z
    .object({
        scope: z.enum(["single", "month"]),
        month: monthValue.nullable(),
        service: serviceSummarySchema.nullable(),
        ministries: z.array(ministrySchema),
        variant: autoFillVariantSchema,
        fingerprint: autoFillFingerprintSchema,
        proposals: z.array(autoFillProposalGroupSchema),
        unfilled: z.array(autoFillUnfilledSchema),
        skipped: z.array(autoFillSkippedSchema),
        proposedCount: z.number().int().nonnegative(),
        unfilledCount: z.number().int().nonnegative(),
        skippedCount: z.number().int().nonnegative(),
    })
    .meta({ id: "AutoFillPreview" });
export type AutoFillPreview = z.infer<typeof autoFillPreviewSchema>;

export const autoFillResultSchema = z
    .object({
        appliedSchedules: z.array(
            z.object({
                scheduleId: z.uuid(),
                serviceId: z.uuid(),
                ministryId: z.uuid(),
                addedCount: z.number().int().nonnegative(),
            }),
        ),
        addedCount: z.number().int().nonnegative(),
        unfilledCount: z.number().int().nonnegative(),
    })
    .meta({ id: "AutoFillResult" });
export type AutoFillResult = z.infer<typeof autoFillResultSchema>;
