import type { useTranslations } from "next-intl";
import { z } from "zod";
import { MINISTRY_COLORS, MINISTRY_ICONS } from "@/features/ministries/schemas";
import { paginationQuery, paginatedSchema } from "@/lib/api/pagination";

type Validation = ReturnType<typeof useTranslations<"Validation">>;

export const serviceChurchParams = z.object({ id: z.uuid().meta({ description: "The Church's id" }) });
export const serviceParams = serviceChurchParams.extend({
    serviceId: z.uuid().meta({ description: "The dated Service's id" }),
});

const monthSchema = z.string().regex(/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/);
const localDateSchema = z.iso.date().refine((value) => !value.startsWith("0000"));
const localTimeSchema = z.iso.time({ precision: -1 });

export const coverageTargetSchema = (t: Validation) =>
    z
        .number(t("positionCoverageInvalid"))
        .int(t("positionCoverageInvalid"))
        .min(1, t("positionCoverageInvalid"))
        .max(2147483647, t("positionCoverageInvalid"));

export const servicePlanPositionInputSchema = (t: Validation) =>
    z.object({
        positionId: z.string().trim().min(1, t("servicePlanPositionRequired")),
        coverageOverride: coverageTargetSchema(t).nullable().optional(),
    });

export const servicePlanMinistryInputSchema = (t: Validation) =>
    z.object({
        ministryId: z.uuid(t("servicePlanMinistryInvalid")),
        positions: z
            .array(servicePlanPositionInputSchema(t))
            .min(1, t("servicePlanPositionsRequired"))
            .refine((items) => new Set(items.map((item) => item.positionId)).size === items.length, t("servicePlanPositionDuplicate")),
    });

export const servicePlanInputSchema = (t: Validation) =>
    z
        .array(servicePlanMinistryInputSchema(t))
        .refine((items) => new Set(items.map((item) => item.ministryId)).size === items.length, t("servicePlanMinistryDuplicate"));

export type ServicePlanPositionInput = z.infer<ReturnType<typeof servicePlanPositionInputSchema>>;
export type ServicePlanMinistryInput = z.infer<ReturnType<typeof servicePlanMinistryInputSchema>>;
export type ServicePlanInput = z.infer<ReturnType<typeof servicePlanInputSchema>>;

export const serviceSeriesPlanPositionSchema = z.object({
    positionId: z.string(),
    name: z.string().nullable(),
    implicit: z.boolean(),
    archived: z.boolean(),
    needsReview: z.boolean(),
    defaultCoverage: z.number().int().positive(),
    coverageOverride: z.number().int().positive().nullable(),
    coverage: z.number().int().positive(),
    coverageSource: z.enum(["position", "series"]),
});

export const serviceSeriesPlanMinistrySchema = z.object({
    ministryId: z.string(),
    name: z.string(),
    icon: z.enum(MINISTRY_ICONS),
    color: z.enum(MINISTRY_COLORS),
    needsReview: z.boolean(),
    positions: z.array(serviceSeriesPlanPositionSchema),
});

export const servicePlanPositionSchema = z.object({
    positionId: z.string(),
    name: z.string().nullable(),
    implicit: z.boolean(),
    archived: z.boolean(),
    needsReview: z.boolean(),
    defaultCoverage: z.number().int().positive(),
    coverageOverride: z.number().int().positive().nullable(),
    coverage: z.number().int().positive(),
    coverageSource: z.enum(["position", "series", "service"]),
});

export const servicePlanMinistrySchema = z.object({
    ministryId: z.string(),
    name: z.string(),
    icon: z.enum(MINISTRY_ICONS),
    color: z.enum(MINISTRY_COLORS),
    needsReview: z.boolean(),
    positions: z.array(servicePlanPositionSchema),
});

export const selectableServicePositionSchema = z.object({
    positionId: z.string(),
    name: z.string().nullable(),
    implicit: z.boolean(),
    defaultCoverage: z.number().int().positive(),
});

export const selectableServiceMinistrySchema = z.object({
    ministryId: z.string(),
    name: z.string(),
    icon: z.enum(MINISTRY_ICONS),
    color: z.enum(MINISTRY_COLORS),
    positions: z.array(selectableServicePositionSchema),
});

export type ServiceSeriesPlanPosition = z.infer<typeof serviceSeriesPlanPositionSchema>;
export type ServiceSeriesPlanMinistry = z.infer<typeof serviceSeriesPlanMinistrySchema>;
export type ServicePlanPosition = z.infer<typeof servicePlanPositionSchema>;
export type ServicePlanMinistry = z.infer<typeof servicePlanMinistrySchema>;
export type SelectableServicePosition = z.infer<typeof selectableServicePositionSchema>;
export type SelectableServiceMinistry = z.infer<typeof selectableServiceMinistrySchema>;

const servicePatternSchema = (t: Validation) =>
    z.object({
        name: z.string().trim().min(1, t("serviceNameRequired")).max(120, t("serviceNameTooLong")),
        startTime: z.iso.time({ precision: -1, error: t("serviceTimeInvalid") }),
        endTime: z.iso.time({ precision: -1, error: t("serviceTimeInvalid") }),
        endsNextDay: z.boolean(),
    });

type AnnouncedHours = { startTime: string; endTime: string; endsNextDay: boolean };

/** Whether the hours, as a clock on the wall shows them, end after they start. */
export const endsAfterStart = ({ startTime, endTime, endsNextDay }: AnnouncedHours) => endsNextDay || endTime > startTime;

const announcedHoursSchema = z.object({ startTime: z.iso.time(), endTime: z.iso.time(), endsNextDay: z.boolean() });

/** For a form: the hours are checked beside the end, and together with the other fields, whatever is wrong with those. */
const refuseEndBeforeStart = (t: Validation) => ({
    path: ["endTime"],
    error: t("serviceEndBeforeStart"),
    when: ({ value }: { value: unknown }) => announcedHoursSchema.safeParse(value).success,
});

const serviceDateInputSchema = (t: Validation) =>
    z.iso.date(t("serviceDateInvalid")).refine((value) => !value.startsWith("0000"), t("serviceDateInvalid"));

export const createServiceSchema = (t: Validation) =>
    servicePatternSchema(t).extend({
        localDate: serviceDateInputSchema(t),
        ministries: servicePlanInputSchema(t).optional(),
    });

/**
 * What the Service's forms check before sending. On a day the clocks go back, 1:50 may come before 1:10: only the service
 * knows, so `clocksGoBack` leaves that day to it.
 */
export const serviceFormSchema = (t: Validation, clocksGoBack: (localDate: string) => boolean) =>
    createServiceSchema(t).refine((values) => endsAfterStart(values) || clocksGoBack(values.localDate), refuseEndBeforeStart(t));

const weekdaySchema = z.number().int().min(1).max(7);
const seriesSuggestionSchema = z.object({ key: z.enum(["sabbath", "wednesday", "sunday"]), weekday: weekdaySchema });
export type ServiceSeriesSuggestion = z.infer<typeof seriesSuggestionSchema>;

export const createServiceSeriesSchema = (t: Validation) =>
    servicePatternSchema(t).extend({
        weekday: weekdaySchema,
        effectiveStartDate: serviceDateInputSchema(t).optional(),
        ministries: servicePlanInputSchema(t).optional(),
    });

export const createServiceSeriesFormSchema = (t: Validation) =>
    createServiceSeriesSchema(t).refine(endsAfterStart, refuseEndBeforeStart(t));

export type CreateServiceSeriesInput = z.infer<ReturnType<typeof createServiceSeriesSchema>>;

export const serviceSeriesParams = serviceChurchParams.extend({
    seriesId: z.uuid().meta({ description: "The weekly Service series' id" }),
});

export const serviceSeriesEditFormSchema = (t: Validation) =>
    servicePatternSchema(t)
        .extend({
            weekday: weekdaySchema,
            effectiveDate: serviceDateInputSchema(t),
            ministries: servicePlanInputSchema(t),
        })
        .refine(endsAfterStart, refuseEndBeforeStart(t));

export type ServiceSeriesEditFormInput = z.infer<ReturnType<typeof serviceSeriesEditFormSchema>>;

export const draftDiscardConfirmationSchema = z.object({ discardDraftIds: z.array(z.uuid()).optional() });
export const draftDiscardDetailsSchema = z.object({ draftIds: z.array(z.uuid()) });

export const updateServiceSeriesSchema = (t: Validation) =>
    servicePatternSchema(t)
        .extend({ weekday: weekdaySchema, ministries: servicePlanInputSchema(t) })
        .partial()
        .extend({
            effectiveDate: serviceDateInputSchema(t),
            ...draftDiscardConfirmationSchema.shape,
        })
        .refine(
            ({ effectiveDate: _effectiveDate, discardDraftIds: _discardDraftIds, ...changes }) =>
                Object.values(changes).some((value) => value !== undefined),
            t("serviceEditRequired"),
        );

export type UpdateServiceSeriesInput = z.infer<ReturnType<typeof updateServiceSeriesSchema>>;

export const pauseServiceSeriesSchema = (t: Validation) =>
    z.object({
        pauseDate: serviceDateInputSchema(t),
        resumeDate: serviceDateInputSchema(t).optional(),
    });

export const pauseServiceSeriesFormSchema = (t: Validation) =>
    z.object({
        pauseDate: serviceDateInputSchema(t),
        resumeDate: z.union([z.literal(""), serviceDateInputSchema(t)]),
    });

export type PauseServiceSeriesInput = z.infer<ReturnType<typeof pauseServiceSeriesSchema>>;
export type PauseServiceSeriesFormInput = z.infer<ReturnType<typeof pauseServiceSeriesFormSchema>>;

export const resumeServiceSeriesSchema = (t: Validation) =>
    z.object({
        resumeDate: serviceDateInputSchema(t),
    });

export type ResumeServiceSeriesInput = z.infer<ReturnType<typeof resumeServiceSeriesSchema>>;

const serviceSeriesPatternSchema = z.object({
    effectiveDate: localDateSchema,
    name: z.string(),
    weekday: weekdaySchema,
    startTime: localTimeSchema,
    endTime: localTimeSchema,
    endsNextDay: z.boolean(),
    ministries: z.array(serviceSeriesPlanMinistrySchema),
});

export const serviceSeriesSchema = z.object({
    id: z.string(),
    name: z.string(),
    weekday: weekdaySchema,
    startTime: localTimeSchema,
    endTime: localTimeSchema,
    endsNextDay: z.boolean(),
    effectiveStartDate: localDateSchema,
    patternEffectiveDate: localDateSchema,
    pausedFrom: localDateSchema.nullable(),
    resumesOn: localDateSchema.nullable(),
    planStatus: z.enum(["ready", "needsReview"]),
    ministries: z.array(serviceSeriesPlanMinistrySchema),
    patterns: z.array(serviceSeriesPatternSchema),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export const serviceSeriesListSchema = paginatedSchema(serviceSeriesSchema).extend({
    today: localDateSchema,
    suggestions: z.array(seriesSuggestionSchema),
});
export const serviceSeriesApiListSchema = serviceSeriesListSchema.extend({
    suggestions: z.array(seriesSuggestionSchema.extend({ name: z.string() })),
});
export type ServiceSeries = z.infer<typeof serviceSeriesSchema>;
export type ServiceSeriesList = z.infer<typeof serviceSeriesListSchema>;

export const updateServiceSchema = (t: Validation) =>
    createServiceSchema(t)
        .partial()
        .extend(draftDiscardConfirmationSchema.shape)
        .refine(
            ({ discardDraftIds: _discardDraftIds, ...changes }) => Object.values(changes).some((value) => value !== undefined),
            t("serviceEditRequired"),
        );

export type UpdateServiceInput = z.infer<ReturnType<typeof updateServiceSchema>>;
export type CreateServiceInput = z.infer<ReturnType<typeof createServiceSchema>>;

const offsetSchema = z.string().regex(/^[+-](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
const pendingTimeSchema = z.object({ reason: z.enum(["skipped", "repeated"]), offsets: z.array(offsetSchema) });

const timeChoiceSchema = (t: Validation) =>
    z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("offset"), offset: offsetSchema }),
        z.object({ kind: z.literal("time"), time: z.iso.time({ precision: -1, error: t("serviceTimeInvalid") }) }),
    ]);

/** `missingAt`: the field of a form that says that nothing was chosen; without it, it belongs to none. */
export const resolveServiceTimeSchema = (t: Validation, missingAt?: "start" | "end") => {
    const choice = timeChoiceSchema(t).nullish();
    return z.object({ start: choice, end: choice }).refine(({ start, end }) => Boolean(start || end), {
        message: t("serviceTimeChoiceRequired"),
        path: missingAt && [missingAt],
    });
};

export type ResolveServiceTimeInput = z.infer<ReturnType<typeof resolveServiceTimeSchema>>;
export type ServiceTimeChoice = NonNullable<ResolveServiceTimeInput["start"]>;

export const serviceExceptionFields = ["name", "localDate", "startTime", "endTime", "endsNextDay", "ministries"] as const;
export type ServiceExceptionField = (typeof serviceExceptionFields)[number];

export const serviceSchema = z.object({
    id: z.string(),
    seriesId: z.string().nullable(),
    originalWeek: localDateSchema.nullable(),
    exceptionFields: z.array(z.enum(serviceExceptionFields)),
    name: z.string(),
    localDate: localDateSchema,
    startTime: localTimeSchema,
    endTime: localTimeSchema,
    endsNextDay: z.boolean(),
    timeZone: z.string(),
    startsAt: z.date().nullable(),
    endsAt: z.date().nullable(),
    status: z.enum(["scheduled", "cancelled"]),
    hasStarted: z.boolean(),
    timeStatus: z.enum(["pending", "resolved"]),
    pendingTimes: z.object({
        start: pendingTimeSchema.nullable(),
        end: z.union([pendingTimeSchema, z.object({ reason: z.literal("outOfOrder"), offsets: z.array(offsetSchema).max(0) })]).nullable(),
    }),
    planStatus: z.enum(["ready", "needsReview"]),
    ministries: z.array(servicePlanMinistrySchema),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export const listServicesQuery = paginationQuery.extend({ month: monthSchema.optional() });
export type ListServicesQuery = z.infer<typeof listServicesQuery>;
export type Service = z.infer<typeof serviceSchema>;

export const serviceSummarySchema = serviceSchema.pick({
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
export type ServiceSummary = z.infer<typeof serviceSummarySchema>;

export const serviceMonthSchema = paginatedSchema(serviceSchema).extend({
    month: monthSchema,
    days: z.array(
        z.object({
            localDate: localDateSchema,
            count: z.number().int(),
            pendingStartCount: z.number().int(),
            pendingEndCount: z.number().int(),
        }),
    ),
});
export type ServiceMonth = z.infer<typeof serviceMonthSchema>;
