import type { useTranslations } from "next-intl";
import { z } from "zod";
import { coverageTargetSchema, listServicesQuery, serviceParams, serviceSchema } from "@/features/services/schemas";
import { paginatedSchema } from "@/lib/api/pagination";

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

const serviceSummarySchema = serviceSchema.pick({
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
const ministrySchema = z.object({ ministryId: z.uuid(), name: z.string() });
const scheduleStatusSchema = z.enum(["absent", "draft"]);

export const scheduleMonthSchema = paginatedSchema(
    z.object({
        service: serviceSummarySchema,
        ministries: z.array(ministrySchema.extend({ status: scheduleStatusSchema })),
    }),
).extend({ month: listServicesQuery.shape.month.unwrap(), ministries: z.array(ministrySchema) });
export type ScheduleMonth = z.infer<typeof scheduleMonthSchema>;

export const scheduleSchema = z.object({
    id: z.uuid().nullable(),
    status: scheduleStatusSchema,
    canEdit: z.boolean(),
    service: serviceSummarySchema,
    ministry: ministrySchema,
    updatedAt: z.date(),
    positions: z.array(
        z.object({
            positionId: z.string(),
            name: z.string().nullable(),
            target: z.number().int(),
            targetOverride: z.number().int().nullable(),
        }),
    ),
});
export type Schedule = z.infer<typeof scheduleSchema>;
