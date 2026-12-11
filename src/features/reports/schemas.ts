import { z } from "zod";
import { sortQuery } from "@/lib/api/pagination";

// Reports (GLOSSARY.md): computed live from Published Schedules, never saved. Each Report answers in full, unpaginated:
// its period bounds it (`.claude/rules/api-first.md`).

/** The longest period a Report covers, in days, both ends included. */
export const MAX_REPORT_DAYS = 366;

/** What a Report is served as: chosen by the `Accept` header of `/api/v1`, recorded in the audit log. */
export const REPORT_FORMATS = ["json", "csv"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export const REPORT_KINDS = ["participation", "frequency"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** A query value that may repeat (`?ministryId=a&ministryId=b`): one value or several, read as a list. */
const repeatable = <T extends z.ZodType>(item: T) =>
    z.preprocess((value) => (value === undefined || value === "" ? [] : Array.isArray(value) ? value : [value]), z.array(item));

/** The filters every Report takes. */
export const reportFiltersQuery = z.object({
    /** First local date of the period (`YYYY-MM-DD`), included */
    from: z.iso.date(),
    /** Last local date of the period, included */
    to: z.iso.date(),
    /** Ministries to report on (repeatable); none means every Ministry the caller may report on */
    ministryId: repeatable(z.uuid()),
    /** Whether Guests and their Assignments count (default true) */
    includeGuests: z.stringbool().default(true),
});

export type ReportFiltersQuery = z.infer<typeof reportFiltersQuery>;

export const PARTICIPATION_SORT_FIELDS = ["name", "served", "confirmedUpcoming", "pendingOrNoResponse", "declined"] as const;

export const participationQuery = reportFiltersQuery.extend({ sort: sortQuery(PARTICIPATION_SORT_FIELDS, "name:asc") });
export type ParticipationQuery = z.infer<typeof participationQuery>;

const reportMinistrySchema = z
    .object({ id: z.string(), name: z.string(), deleted: z.boolean().describe("The Ministry was deleted: its past Schedules still count") })
    .meta({ id: "ReportMinistry" });

export type ReportMinistry = z.infer<typeof reportMinistrySchema>;

export const reportMinistriesSchema = z.object({ data: z.array(reportMinistrySchema) }).meta({ id: "ReportMinistries" });

/** The filters as the Report applied them. */
const reportFiltersSchema = z.object({
    from: z.iso.date(),
    to: z.iso.date(),
    includeGuests: z.boolean(),
    /** The Ministries reported on: those asked for, or every one in the caller's reach, by name */
    ministries: z.array(reportMinistrySchema),
});

/** A person as Reports name them: `null` when removed, or masked while awaiting Consent. */
const reportPersonSchema = z
    .object({
        id: z.string().describe("The Person's id"),
        name: z.string(),
        guest: z.boolean(),
        inactive: z.boolean().describe("Their Link is inactive, or (Participation) they no longer serve in the Ministries reported on"),
    })
    .meta({ id: "ReportPerson" });

const participationCounts = {
    served: z.number().int().describe("Confirmed Assignments of Services that have ended"),
    confirmedUpcoming: z.number().int().describe("Confirmed Assignments of Services that have not ended"),
    pendingOrNoResponse: z.number().int().describe("Pending Assignments, a Service that has ended included (No response)"),
    declined: z.number().int(),
};

export const participationRowSchema = z
    .object({
        person: reportPersonSchema.nullable(),
        removed: z.boolean().describe("Every removed person's Assignments, folded into this one row"),
        awaitingConsent: z.boolean().describe("For the Instance administrator: everyone awaiting Consent, folded into this one row"),
        ...participationCounts,
    })
    .meta({ id: "ParticipationRow" });

export type ParticipationRow = z.infer<typeof participationRowSchema>;

export const participationReportSchema = z
    .object({
        filters: reportFiltersSchema.extend({ sort: z.enum(participationQuery.shape.sort.unwrap().options) }),
        totals: z.object(participationCounts),
        rows: z.array(participationRowSchema),
    })
    .meta({ id: "ParticipationReport" });

export type ParticipationReport = z.infer<typeof participationReportSchema>;

export const FREQUENCY_SORT_FIELDS = [
    "name",
    "services",
    "target",
    "filled",
    "vacant",
    "overTarget",
    "confirmed",
    "pending",
    "declined",
    "confirmationRate",
    "declineRate",
] as const;

export const frequencyQuery = reportFiltersQuery.extend({ sort: sortQuery(FREQUENCY_SORT_FIELDS, "name:asc") });
export type FrequencyQuery = z.infer<typeof frequencyQuery>;

const frequencyFigures = {
    services: z.number().int().describe("Services of the period with a Published Schedule of the Ministry (publishing the Position)"),
    target: z.number().int().describe("Coverage targets as published, summed over those Services"),
    filled: z.number().int().describe("Confirmed plus Pending Assignments"),
    vacant: z.number().int().describe("Places short of the target, each Service's never below zero"),
    overTarget: z.number().int().describe("Assignments beyond the target, each Service's never below zero"),
    confirmed: z.number().int(),
    pending: z.number().int().describe("Pending Assignments, a Service that has ended included (No response)"),
    declined: z.number().int(),
    confirmationRate: z
        .number()
        .nullable()
        .describe("Confirmed / (Confirmed + Pending + Declined), from 0 to 1; null when nobody was assigned"),
    declineRate: z.number().nullable().describe("Declined / (Confirmed + Pending + Declined), from 0 to 1; null when nobody was assigned"),
};

export type FrequencyFigures = z.infer<z.ZodObject<typeof frequencyFigures>>;

export const frequencyPositionSchema = z
    .object({
        positionId: z.string(),
        name: z
            .string()
            .nullable()
            .describe("Its name in its latest publication of the period; null for the Ministry's implicit Position (General)"),
        ...frequencyFigures,
    })
    .meta({ id: "FrequencyPosition" });

export const frequencyMinistrySchema = z
    .object({ ...reportMinistrySchema.shape, ...frequencyFigures, positions: z.array(frequencyPositionSchema) })
    .meta({ id: "FrequencyMinistry" });

export type FrequencyMinistry = z.infer<typeof frequencyMinistrySchema>;

export const frequencyReportSchema = z
    .object({
        filters: reportFiltersSchema.extend({ sort: z.enum(frequencyQuery.shape.sort.unwrap().options) }),
        totals: z.object(frequencyFigures),
        ministries: z.array(frequencyMinistrySchema),
    })
    .meta({ id: "FrequencyReport" });

export type FrequencyReport = z.infer<typeof frequencyReportSchema>;

/** A Report request's query string as the filters read it: every `ministryId`, not just the last. */
export const reportParamsOf = (params: URLSearchParams) => ({ ...Object.fromEntries(params), ministryId: params.getAll("ministryId") });
