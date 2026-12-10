import { z } from "zod";
import { ministryAppearanceSchema, ministryColorSchema, ministryIconSchema } from "@/features/ministries/schemas";
import { consentPageSchema } from "@/features/privacy/schemas";
import { conflictSchema, myAssignmentSchema, publishBlockerSchema } from "@/features/schedules/schemas";
import { serviceChurchParams, serviceSummarySchema } from "@/features/services/schemas";
import { swapRequestDetailSchema } from "@/features/swaps/schemas";

// Contract of the unified Church Home (`GET /api/v1/churches/{id}/home` and `/<church>`).

export const HOME_ASSIGNMENTS_LIMIT = 20;
export const HOME_SWAPS_LIMIT = 50;
export const HOME_CHURCH_ATTENTION_LIMIT = 50;
export const HOME_OPERATIONAL_DAYS = 28;

export const homeChurchParams = serviceChurchParams;

/** Contact-free Person shape shared across Church Home sections (never exposes email or phone). */
export const homePersonSchema = z
    .object({
        personId: z.uuid(),
        name: z.string(),
        photo: z.string().nullable(),
    })
    .meta({ id: "HomePerson" });
export type HomePerson = z.infer<typeof homePersonSchema>;

/** Compact Ministry header shared across Church Home sections. */
export const homeMinistryHeaderSchema = z
    .object({
        id: z.uuid(),
        name: z.string(),
        icon: ministryIconSchema,
        color: ministryColorSchema,
    })
    .meta({ id: "HomeMinistryHeader" });
export type HomeMinistryHeader = z.infer<typeof homeMinistryHeaderSchema>;

export const homeSwapRequestSchema = swapRequestDetailSchema
    .extend({
        ministry: ministryAppearanceSchema,
    })
    .meta({ id: "HomeSwapRequest" });
export type HomeSwapRequest = z.infer<typeof homeSwapRequestSchema>;

function cappedListSchema<T extends z.ZodType>(item: T) {
    return z.object({
        items: z.array(item),
        total: z.number().int().nonnegative(),
        hasMore: z.boolean(),
    });
}

export const homeSwapsSectionSchema = cappedListSchema(homeSwapRequestSchema);
export type HomeSwapsSection = z.infer<typeof homeSwapsSectionSchema>;

export const homeAssignmentsSectionSchema = z.object({
    items: z.array(myAssignmentSchema),
    total: z.number().int().nonnegative(),
    pendingCount: z.number().int().nonnegative(),
    hasMore: z.boolean(),
});
export type HomeAssignmentsSection = z.infer<typeof homeAssignmentsSectionSchema>;

export const homePersonalSectionSchema = z
    .object({
        consentPrompt: consentPageSchema.nullable(),
        receivedSwaps: homeSwapsSectionSchema,
        assignments: homeAssignmentsSectionSchema,
        sentSwaps: homeSwapsSectionSchema,
    })
    .meta({ id: "HomePersonalSection" });
export type HomePersonalSection = z.infer<typeof homePersonalSectionSchema>;

export const homeNextServiceAssignmentSchema = z.object({
    id: z.uuid(),
    positionName: z.string().nullable(),
    status: z.enum(["pending", "confirmed"]),
    person: homePersonSchema.nullable(),
    awaitingConsent: z.boolean(),
});
export type HomeNextServiceAssignment = z.infer<typeof homeNextServiceAssignmentSchema>;

export const homeNextServiceMinistrySchema = z.object({
    ministry: homeMinistryHeaderSchema,
    scheduleId: z.uuid(),
    publishedAt: z.date(),
    assignments: z.array(homeNextServiceAssignmentSchema),
});
export type HomeNextServiceMinistry = z.infer<typeof homeNextServiceMinistrySchema>;

export const homeNextServiceSchema = z
    .object({
        service: serviceSummarySchema,
        ministries: z.array(homeNextServiceMinistrySchema),
    })
    .meta({ id: "HomeNextService" });
export type HomeNextService = z.infer<typeof homeNextServiceSchema>;

export const homeTimePendingServicesSchema = cappedListSchema(serviceSummarySchema);
export type HomeTimePendingServices = z.infer<typeof homeTimePendingServicesSchema>;

export const homeLeaderlessMinistriesSchema = cappedListSchema(homeMinistryHeaderSchema);
export type HomeLeaderlessMinistries = z.infer<typeof homeLeaderlessMinistriesSchema>;

export const homeChurchAttentionSchema = z
    .object({
        privacySetupNeeded: z.boolean(),
        timePendingServices: homeTimePendingServicesSchema,
        leaderlessMinistries: homeLeaderlessMinistriesSchema,
        consentPendingCount: z.number().int().nonnegative().nullable(),
        /** Since when the Church's EvolutionAPI number, once connected, is disconnected; null: no open incident */
        whatsAppDisconnectedSince: z.date().nullable(),
    })
    .meta({ id: "HomeChurchAttention" });
export type HomeChurchAttention = z.infer<typeof homeChurchAttentionSchema>;

const attentionScheduleSchema = z.object({ service: serviceSummarySchema, scheduleId: z.uuid() });
const attentionPositionSchema = attentionScheduleSchema.extend({
    positionId: z.string(),
    positionName: z.string().nullable(),
});
const attentionAssignmentSchema = attentionPositionSchema.extend({
    assignmentId: z.uuid(),
    person: homePersonSchema.nullable(),
});
const attentionScheduleStatusSchema = z.enum(["draft", "published"]);

export const homeMinistryAttentionSchema = z
    .object({
        ministry: homeMinistryHeaderSchema,
        isOwnLed: z.boolean(),
        missingOrDraftSchedules: z.array(
            attentionScheduleSchema.extend({
                status: z.enum(["absent", "draft"]),
                scheduleId: z.uuid().nullable(),
                publishBlockers: z.array(publishBlockerSchema),
            }),
        ),
        vacantPositions: z.array(
            attentionPositionSchema.extend({
                scheduleStatus: attentionScheduleStatusSchema,
                target: z.number().int().nonnegative(),
                filled: z.number().int().nonnegative(),
                remainingVacancies: z.number().int().positive(),
            }),
        ),
        declinedAwaitingReplacement: z.array(attentionAssignmentSchema.extend({ respondedAt: z.date().nullable() })),
        pendingFollowUp: z.array(
            attentionAssignmentSchema.extend({
                confirmationDeadline: z.iso.date().nullable(),
                overdue: z.boolean(),
                daysUntil: z.number().int(),
            }),
        ),
        conflicts: z.array(
            attentionAssignmentSchema.extend({ scheduleStatus: attentionScheduleStatusSchema, conflicts: z.array(conflictSchema) }),
        ),
        notNotified: z.array(attentionAssignmentSchema),
        awaitingConsent: z.array(attentionAssignmentSchema.extend({ scheduleStatus: attentionScheduleStatusSchema })),
    })
    .meta({ id: "HomeMinistryAttention" });
export type HomeMinistryAttention = z.infer<typeof homeMinistryAttentionSchema>;

export const churchHomeSchema = z
    .object({
        personal: homePersonalSectionSchema.nullable(),
        nextService: homeNextServiceSchema.nullable(),
        churchAttention: homeChurchAttentionSchema.nullable(),
        ministryAttention: z.array(homeMinistryAttentionSchema).nullable(),
    })
    .meta({ id: "ChurchHome" });
export type ChurchHome = z.infer<typeof churchHomeSchema>;
