import { z } from "zod";
import { ministryColorSchema, ministryIconSchema } from "@/features/ministries/schemas";
import { consentPageSchema } from "@/features/privacy/schemas";
import { myAssignmentSchema } from "@/features/schedules/schemas";
import { serviceChurchParams } from "@/features/services/schemas";
import { swapRequestDetailSchema } from "@/features/swaps/schemas";

// Contract of the unified Church Home (`GET /api/v1/churches/{id}/home` and `/<church>`).

export const HOME_ASSIGNMENTS_LIMIT = 20;
export const HOME_SWAPS_LIMIT = 50;

export const homeChurchParams = serviceChurchParams;

export const homeSwapMinistrySchema = z.object({
    ministryId: z.uuid(),
    name: z.string(),
    icon: ministryIconSchema,
    color: ministryColorSchema,
});

export const homeSwapRequestSchema = swapRequestDetailSchema
    .extend({
        ministry: homeSwapMinistrySchema,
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

export const churchHomeSchema = z
    .object({
        personal: homePersonalSectionSchema.nullable(),
        nextService: z.null(),
        churchAttention: z.null(),
        ministryAttention: z.null(),
    })
    .meta({ id: "ChurchHome" });
export type ChurchHome = z.infer<typeof churchHomeSchema>;
