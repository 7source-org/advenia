import { z } from "zod";
import { sortQuery } from "@/lib/api/pagination";

// Reports (GLOSSARY.md): computed live from Published Schedules, never saved. Each Report answers in full, unpaginated:
// its period bounds it (`.claude/rules/api-first.md`).

/** The longest period a Report covers, in days, both ends included. */
export const MAX_REPORT_DAYS = 366;

/** What a Report is served as: chosen by the `Accept` header of `/api/v1`, recorded in the audit log. */
export const REPORT_FORMATS = ["json", "csv", "xlsx", "pdf"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** The formats a Report is sent in as a file (an attachment): every one but JSON. */
export type ReportFileFormat = Exclude<ReportFormat, "json">;

/** The media type of each Report format: what the `Accept` header asks for, and what the file is sent as. */
export const REPORT_MEDIA_TYPES: Record<ReportFormat, string> = {
    json: "application/json",
    csv: "text/csv",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pdf: "application/pdf",
};

export const REPORT_KINDS = ["schedules", "participation", "frequency", "swaps"] as const;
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

export const SWAP_OUTCOMES = ["pending", "accepted", "refused", "withdrawn", "void"] as const;
export const SWAP_KINDS = ["swap", "handover"] as const;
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

export const SWAP_HISTORY_SORT_FIELDS = [
    "requestedAt",
    "resolvedAt",
    "kind",
    "outcome",
    "ministry",
    "requester",
    "recipient",
    "serviceDate",
] as const;

export const swapHistoryQuery = reportFiltersQuery.extend({
    /** Outcomes to show (repeatable); none means every outcome */
    outcome: repeatable(z.enum(SWAP_OUTCOMES)),
    /** Kinds to show (repeatable); none means Swaps and Handovers */
    kind: repeatable(z.enum(SWAP_KINDS)),
    sort: sortQuery(SWAP_HISTORY_SORT_FIELDS, "requestedAt:desc"),
});
export type SwapHistoryQuery = z.infer<typeof swapHistoryQuery>;

/** Someone a Report names: the person, or why they are not named. */
const reportPartySchema = z
    .object({
        person: reportPersonSchema.nullable(),
        removed: z.boolean().describe("The person was removed from the Church"),
        awaitingConsent: z.boolean().describe("For the Instance administrator: the person awaits Consent, so is not named"),
    })
    .meta({ id: "ReportParty" });

export type ReportParty = z.infer<typeof reportPartySchema>;

/** A Service as Reports name it: its date and hours in its own time zone. */
const reportServiceSchema = z.object({
    id: z.string(),
    name: z.string(),
    localDate: z.iso.date(),
    startTime: z.string().describe("`HH:mm` in the Service's time zone"),
    endTime: z.string(),
    endsNextDay: z.boolean(),
    timeZone: z.string(),
});

const positionNameSchema = z.string().nullable().describe("The Position as published; null for the Ministry's implicit Position (General)");

const swapAssignmentSchema = z
    .object({ service: reportServiceSchema, positionName: positionNameSchema })
    .meta({ id: "SwapHistoryAssignment" });

export type SwapHistoryAssignment = z.infer<typeof swapAssignmentSchema>;

export const swapHistoryRowSchema = z
    .object({
        id: z.string(),
        kind: z.enum(SWAP_KINDS),
        outcome: z.enum(SWAP_OUTCOMES),
        voidReason: z.enum(SWAP_VOID_REASONS).nullable().describe("Why a Void request was voided; null otherwise"),
        requestedAt: z.iso.datetime(),
        resolvedAt: z.iso.datetime().nullable().describe("When it was accepted, refused, withdrawn or voided; null while Pending"),
        ministry: reportMinistrySchema,
        requester: reportPartySchema,
        recipient: reportPartySchema,
        requesterAssignment: swapAssignmentSchema,
        targetAssignment: swapAssignmentSchema.nullable().describe("The Assignment asked for in exchange; null for a Handover"),
        reason: z
            .string()
            .nullable()
            .optional()
            .describe("The requester's optional reason: only for Church administrators and leaders of the Ministry"),
    })
    .meta({ id: "SwapHistoryRow" });

export type SwapHistoryRow = z.infer<typeof swapHistoryRowSchema>;

export const swapHistoryReportSchema = z
    .object({
        filters: reportFiltersSchema.extend({
            outcome: z.array(z.enum(SWAP_OUTCOMES)),
            kind: z.array(z.enum(SWAP_KINDS)),
            sort: z.enum(swapHistoryQuery.shape.sort.unwrap().options),
        }),
        rows: z.array(swapHistoryRowSchema),
    })
    .meta({ id: "SwapHistoryReport" });

export type SwapHistoryReport = z.infer<typeof swapHistoryReportSchema>;

/** Schedules per period takes the common filters only: its order is the Services' own. */
export const schedulesQuery = reportFiltersQuery;
export type SchedulesQuery = z.infer<typeof schedulesQuery>;

export const SCHEDULED_STATUSES = ["confirmed", "pending", "noResponse", "declined"] as const;

const scheduledAssignmentSchema = z
    .object({
        id: z.string(),
        ...reportPartySchema.shape,
        status: z.enum(SCHEDULED_STATUSES).describe("`noResponse`: still Pending when the Service ended"),
    })
    .meta({ id: "SchedulesReportAssignment" });

export type ScheduledAssignment = z.infer<typeof scheduledAssignmentSchema>;

const scheduledPositionSchema = z
    .object({
        positionId: z.string(),
        name: positionNameSchema,
        target: z.number().int().describe("The Coverage target as published"),
        filled: z.number().int().describe("Confirmed plus Pending Assignments"),
        vacant: z.number().int().describe("Places short of the target, never below zero"),
        overTarget: z.number().int().describe("Assignments beyond the target, never below zero"),
        assignments: z.array(scheduledAssignmentSchema).describe("Who holds each place, then who declined"),
    })
    .meta({ id: "SchedulesReportPosition" });

export type ScheduledPosition = z.infer<typeof scheduledPositionSchema>;

const scheduledMinistrySchema = z
    .object({ ...reportMinistrySchema.shape, positions: z.array(scheduledPositionSchema) })
    .meta({ id: "SchedulesReportMinistry" });

const scheduledServiceSchema = z
    .object({
        ...reportServiceSchema.shape,
        cancelled: z.boolean(),
        ended: z.boolean(),
        ministries: z
            .array(scheduledMinistrySchema)
            .describe("The Ministries reported on with a Published Schedule, by name; empty for a cancelled Service"),
    })
    .meta({ id: "SchedulesReportService" });

export type ScheduledService = z.infer<typeof scheduledServiceSchema>;

export const schedulesReportSchema = z
    .object({
        filters: reportFiltersSchema,
        services: z.array(scheduledServiceSchema).describe("In local date and start time order"),
    })
    .meta({ id: "SchedulesReport" });

export type SchedulesReport = z.infer<typeof schedulesReportSchema>;

export const ASSIGNMENT_HISTORY_STATUSES = ["served", "confirmedUpcoming", "pending", "noResponse", "declined", "cancelled"] as const;
export type AssignmentHistoryStatus = (typeof ASSIGNMENT_HISTORY_STATUSES)[number];

export const assignmentHistoryEntrySchema = z
    .object({
        id: z.string().describe("The Assignment's id"),
        church: z.object({
            id: z.string(),
            name: z.string(),
            slug: z.string(),
            deactivated: z.boolean().describe("The Church was deactivated (it may have moved to another Instance)"),
        }),
        ministry: reportMinistrySchema,
        service: reportServiceSchema,
        positionName: positionNameSchema,
        status: z
            .enum(ASSIGNMENT_HISTORY_STATUSES)
            .describe(
                "`served` (Confirmed, the Service ended), `confirmedUpcoming`, `pending`, `noResponse` (Pending, the Service ended), `declined` or `cancelled` (the Service was cancelled)",
            ),
    })
    .meta({ id: "AssignmentHistoryEntry" });

export type AssignmentHistoryEntry = z.infer<typeof assignmentHistoryEntrySchema>;

export const assignmentHistorySchema = z
    .object({
        counts: z.object({
            served: z.number().int(),
            confirmedUpcoming: z.number().int(),
            pending: z.number().int().describe("Pending Assignments of Services still to end (No response excluded)"),
            declined: z.number().int(),
        }),
        entries: z.array(assignmentHistoryEntrySchema).describe("Newest Service first; Cancelled entries are not counted"),
    })
    .meta({ id: "AssignmentHistory" });

export type AssignmentHistory = z.infer<typeof assignmentHistorySchema>;

/** The formats the Assignment history is served in: no PDF or xlsx. */
export const ASSIGNMENT_HISTORY_FORMATS = ["json", "csv"] as const satisfies readonly ReportFormat[];

/** A Report request's query string as the filters read it: every `ministryId`, not just the last. */
export const reportParamsOf = (params: URLSearchParams) => ({
    ...Object.fromEntries(params),
    ministryId: params.getAll("ministryId"),
    outcome: params.getAll("outcome"),
    kind: params.getAll("kind"),
});
