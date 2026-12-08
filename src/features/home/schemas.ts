import { z } from "zod";
import { ministryAppearanceSchema, ministryColorSchema, ministryIconSchema } from "@/features/ministries/schemas";
import { consentPageSchema } from "@/features/privacy/schemas";
import { myAssignmentSchema } from "@/features/schedules/schemas";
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

export const homeSwapsSectionSchema = z.object({
    items: z.array(homeSwapRequestSchema),
    total: z.number().int().nonnegative(),
    hasMore: z.boolean(),
});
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

export const homeTimePendingServicesSchema = z.object({
    items: z.array(serviceSummarySchema),
    total: z.number().int().nonnegative(),
    hasMore: z.boolean(),
});
export type HomeTimePendingServices = z.infer<typeof homeTimePendingServicesSchema>;

export const homeLeaderlessMinistriesSchema = z.object({
    items: z.array(homeMinistryHeaderSchema),
    total: z.number().int().nonnegative(),
    hasMore: z.boolean(),
});
export type HomeLeaderlessMinistries = z.infer<typeof homeLeaderlessMinistriesSchema>;

export const homeChurchAttentionSchema = z
    .object({
        privacySetupNeeded: z.boolean(),
        timePendingServices: homeTimePendingServicesSchema,
        leaderlessMinistries: homeLeaderlessMinistriesSchema,
        consentPendingCount: z.number().int().nonnegative().nullable(),
    })
    .meta({ id: "HomeChurchAttention" });
export type HomeChurchAttention = z.infer<typeof homeChurchAttentionSchema>;

export const churchHomeSchema = z
    .object({
        personal: homePersonalSectionSchema.nullable(),
        nextService: homeNextServiceSchema.nullable(),
        churchAttention: homeChurchAttentionSchema.nullable(),
        ministryAttention: z.null(),
    })
    .meta({ id: "ChurchHome" });
export type ChurchHome = z.infer<typeof churchHomeSchema>;
