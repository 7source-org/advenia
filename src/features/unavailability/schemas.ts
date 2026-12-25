import type { useTranslations } from "next-intl";
import { z } from "zod";
import { paginationQuery } from "@/lib/api/pagination";

// Contract of the unavailability feature: the times a person cannot serve (GLOSSARY.md, Unavailability), used by the
// service, the Server Actions, the API routes and the OpenAPI documentation.

type Validation = ReturnType<typeof useTranslations<"Validation">>;

export const UNAVAILABILITY_KINDS = ["dates", "weekly"] as const;
export type UnavailabilityKind = (typeof UNAVAILABILITY_KINDS)[number];

export const REASON_MAX_LENGTH = 200;

/** A calendar date (YYYY-MM-DD), year 0000 excluded (Postgres has none) */
const realDate = (value: string) => !value.startsWith("0000");
const localDateSchema = z.iso.date().refine(realDate);
const localTimeSchema = z.iso.time({ precision: -1 });

/** Where an Unavailability holds: the person's own (every Church where their Link is active) or one Church's. */
export const unavailabilityScopeSchema = z.enum(["own", "church"]);

export const unavailabilitySchema = z
    .object({
        id: z.string(),
        scope: unavailabilityScopeSchema.meta({
            description:
                "`own`: the person declared it, it holds in every Church where their Link is active; `church`: a Church recorded it, it holds only there",
        }),
        /** The Church that recorded it; null for the person's own */
        church: z.object({ id: z.string(), name: z.string() }).nullable(),
        kind: z.enum(UNAVAILABILITY_KINDS).meta({ description: "`dates`: a range of days; `weekly`: a weekday that repeats" }),
        startDate: localDateSchema.meta({ description: "`dates`: the first day; `weekly`: the day it was recorded, from which it holds" }),
        endDate: localDateSchema
            .nullable()
            .meta({ description: "The last day (inclusive); null: one day (`dates`) or open-ended (`weekly`)" }),
        weekday: z.number().int().min(0).max(6).nullable().meta({ description: "`weekly` only: 0–6, Sunday first" }),
        startTime: localTimeSchema
            .nullable()
            .meta({ description: "Local `HH:mm` in the Church's time zone; null with `endTime`: all day" }),
        endTime: localTimeSchema.nullable(),
        reason: z
            .string()
            .nullable()
            .optional()
            .meta({ description: "Omitted for a reader who may not read it (the Instance administrator)" }),
        /** Whether the reader may edit and delete it (a Church never edits the person's own) */
        editable: z.boolean(),
        createdAt: z.date(),
        updatedAt: z.date(),
    })
    .meta({ id: "Unavailability" });

export type Unavailability = z.infer<typeof unavailabilitySchema>;

/**
 * An Unavailability as a privacy export holds it: its period and reason, without where it holds (the export's place
 * says it: a Church's block, or the person's own at the Person level) nor what the reader may do with it.
 */
export const unavailabilityRecordSchema = unavailabilitySchema
    .pick({
        id: true,
        kind: true,
        startDate: true,
        endDate: true,
        weekday: true,
        startTime: true,
        endTime: true,
        createdAt: true,
        updatedAt: true,
    })
    .extend({ reason: z.string().nullable() })
    .meta({ id: "UnavailabilityRecord" });

export type UnavailabilityRecord = z.infer<typeof unavailabilityRecordSchema>;

/**
 * A published Assignment of the person that their own Unavailability, as just saved, newly covers: what the offer to
 * decline lists. Decline it through the Schedule's `respond` or, several at once, `declineMyAssignments` (with `publishedAt`).
 */
export const affectedAssignmentSchema = z
    .object({
        /** The Assignment's id */
        id: z.string(),
        church: z.object({ id: z.string(), name: z.string() }),
        ministry: z.object({ id: z.string(), name: z.string() }),
        service: z.object({
            id: z.string(),
            name: z.string(),
            localDate: localDateSchema,
            startTime: localTimeSchema,
            endTime: localTimeSchema,
            endsNextDay: z.boolean(),
            /** IANA time zone of its local date and hours (the Church's) */
            timeZone: z.string(),
            /** null while its hours are under review */
            startsAt: z.date().nullable(),
            endsAt: z.date().nullable(),
        }),
        /** The Position as published; null: the Ministry's implicit Position */
        position: z.string().nullable(),
        status: z.enum(["pending", "confirmed"]),
        /** The publication it belongs to: send it back when declining */
        publishedAt: z.date(),
    })
    .meta({ id: "AffectedAssignment" });

export type AffectedAssignment = z.infer<typeof affectedAssignmentSchema>;

/** The person's own Unavailability as saved, with the Assignments to offer to decline (none for a Church's). */
export const savedUnavailabilitySchema = unavailabilitySchema
    .extend({
        affectedAssignments: z.array(affectedAssignmentSchema).meta({
            description:
                "Your published Pending or Confirmed Assignments, in Services not ended, in every Church where it holds, that it newly covers (on an update, only those the previous period did not). Always empty for one a Church recorded",
        }),
    })
    .meta({ id: "SavedUnavailability" });

export type SavedUnavailability = z.infer<typeof savedUnavailabilitySchema>;

export const listUnavailabilitiesQuery = paginationQuery;
export type ListUnavailabilitiesQuery = z.infer<typeof listUnavailabilitiesQuery>;

export const unavailabilityParams = z.object({ id: z.uuid().meta({ description: "The Unavailability's id" }) });

/** The fields of an Unavailability as written (create: all that apply; update: only those that change). */
export type UnavailabilityFields = {
    kind: UnavailabilityKind;
    startDate: string | null;
    endDate: string | null;
    weekday: number | null;
    startTime: string | null;
    endTime: string | null;
};

/** What makes a written Unavailability inconsistent in itself (the end before today needs the actor: the service's). */
export type UnavailabilityProblem =
    | "UNAVAILABILITY_START_DATE_REQUIRED"
    | "UNAVAILABILITY_WEEKDAY_REQUIRED"
    | "UNAVAILABILITY_END_BEFORE_START"
    | "UNAVAILABILITY_HOURS_INCOMPLETE"
    | "UNAVAILABILITY_HOURS_ORDER";

/** The first problem of an Unavailability's fields, with the field it belongs to, or null when they hold together. */
export function unavailabilityProblem(
    value: UnavailabilityFields,
): { code: UnavailabilityProblem; path: keyof UnavailabilityFields } | null {
    if (value.kind === "dates" && !value.startDate) return { code: "UNAVAILABILITY_START_DATE_REQUIRED", path: "startDate" };
    if (value.kind === "weekly" && value.weekday === null) return { code: "UNAVAILABILITY_WEEKDAY_REQUIRED", path: "weekday" };
    if (value.kind === "dates" && value.startDate && value.endDate && value.endDate < value.startDate)
        return { code: "UNAVAILABILITY_END_BEFORE_START", path: "endDate" };
    if ((value.startTime === null) !== (value.endTime === null)) return { code: "UNAVAILABILITY_HOURS_INCOMPLETE", path: "endTime" };
    // Same-day window: "HH:mm" strings compare in time order; a window never crosses midnight
    if (value.startTime !== null && value.endTime !== null && value.endTime <= value.startTime)
        return { code: "UNAVAILABILITY_HOURS_ORDER", path: "endTime" };
    return null;
}

const PROBLEM_MESSAGES = {
    UNAVAILABILITY_START_DATE_REQUIRED: "unavailabilityStartDateRequired",
    UNAVAILABILITY_WEEKDAY_REQUIRED: "unavailabilityWeekdayRequired",
    UNAVAILABILITY_END_BEFORE_START: "unavailabilityEndBeforeStart",
    UNAVAILABILITY_HOURS_INCOMPLETE: "unavailabilityHoursIncomplete",
    UNAVAILABILITY_HOURS_ORDER: "unavailabilityHoursOrder",
} as const satisfies Record<UnavailabilityProblem, string>;

const fieldSchemas = (t: Validation) => ({
    kind: z.enum(UNAVAILABILITY_KINDS),
    startDate: z.iso.date(t("dateInvalid")).refine(realDate, t("dateInvalid")),
    endDate: z.iso.date(t("dateInvalid")).refine(realDate, t("dateInvalid")).nullable(),
    weekday: z.number(t("unavailabilityWeekdayRequired")).int().min(0).max(6).nullable(),
    startTime: z.iso.time({ precision: -1, error: t("unavailabilityTimeInvalid") }).nullable(),
    endTime: z.iso.time({ precision: -1, error: t("unavailabilityTimeInvalid") }).nullable(),
    /** Trimmed; empty is no reason */
    reason: z
        .string()
        .trim()
        .max(REASON_MAX_LENGTH, t("maxLength", { max: REASON_MAX_LENGTH }))
        .nullable()
        .transform((value) => value || null),
});

/**
 * Create: a `dates` one takes a start date and an optional end date (absent: one day); a `weekly` one a weekday and an
 * optional end date (it holds from the day it is recorded). Both or no hours (none: all day); an optional reason.
 */
export const createUnavailabilitySchema = (t: Validation) => {
    const fields = fieldSchemas(t);
    return z
        .object({
            kind: fields.kind,
            startDate: fields.startDate.nullable().optional(),
            endDate: fields.endDate.optional(),
            weekday: fields.weekday.optional(),
            startTime: fields.startTime.optional(),
            endTime: fields.endTime.optional(),
            reason: fields.reason.optional(),
        })
        .superRefine((value, context) => {
            const problem = unavailabilityProblem({
                kind: value.kind,
                startDate: value.startDate ?? null,
                endDate: value.endDate ?? null,
                weekday: value.weekday ?? null,
                startTime: value.startTime ?? null,
                endTime: value.endTime ?? null,
            });
            if (problem) context.addIssue({ code: "custom", path: [problem.path], message: t(PROBLEM_MESSAGES[problem.code]) });
        });
};

export type CreateUnavailabilityInput = z.infer<ReturnType<typeof createUnavailabilitySchema>>;

/** PATCH: only the fields sent change (`null` clears); the result must still hold together. */
export const updateUnavailabilitySchema = (t: Validation) => {
    const fields = fieldSchemas(t);
    return (
        z
            // A weekly one has no start date to send: it keeps the day it was recorded
            .object({ ...fields, startDate: fields.startDate.nullable() })
            .partial()
            .refine((value) => Object.keys(value).length > 0, t("required"))
    );
};

export type UpdateUnavailabilityInput = z.infer<ReturnType<typeof updateUnavailabilitySchema>>;

/** The form's values: every field as typed, "All day" instead of empty hours; turned into a create or update body. */
export const unavailabilityFormSchema = (t: Validation) =>
    z
        .object({
            kind: z.enum(UNAVAILABILITY_KINDS),
            startDate: z.string(),
            endDate: z.string(),
            weekday: z.number().int().min(0).max(6),
            allDay: z.boolean(),
            startTime: z.string(),
            endTime: z.string(),
            reason: z.string(),
        })
        .transform(
            ({
                kind,
                startDate,
                endDate,
                weekday,
                allDay,
                startTime,
                endTime,
                reason,
            }): z.input<ReturnType<typeof createUnavailabilitySchema>> => ({
                kind,
                startDate: kind === "dates" ? startDate || null : null,
                endDate: endDate || null,
                weekday: kind === "weekly" ? weekday : null,
                startTime: allDay ? null : startTime || null,
                endTime: allDay ? null : endTime || null,
                reason,
            }),
        )
        .pipe(createUnavailabilitySchema(t));

export type UnavailabilityFormValues = z.input<ReturnType<typeof unavailabilityFormSchema>>;
/** The body the form sends: complete, so it serves both to create and to replace every field on update. */
export type UnavailabilityFormOutput = z.output<ReturnType<typeof unavailabilityFormSchema>>;
