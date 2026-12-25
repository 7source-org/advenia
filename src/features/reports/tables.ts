import { Temporal } from "@js-temporal/polyfill";
import type { ReportLabels } from "./labels";
import type {
    AssignmentHistory,
    FrequencyFigures,
    FrequencyReport,
    ParticipationReport,
    ParticipationRow,
    ReportKind,
    ReportMinistry,
    ReportParty,
    ScheduledService,
    SchedulesReport,
    SwapHistoryAssignment,
    SwapHistoryReport,
    SwapHistoryRow,
} from "./schemas";

// A Report as a table: the columns and rows every file of it shows (CSV, xlsx, PDF), in the
// Report's order and the viewer's language. Each renderer writes these cells its own way; none decides what they hold.

/**
 * How a column's cells are written: `text`; `number`; `rate`, a percentage with at most one decimal (`null` when
 * nobody was assigned); `date`, a local date `YYYY-MM-DD`; `dateTime`, a local date and time `YYYY-MM-DDTHH:mm`;
 * `dateHours`, a local date and then its hours, `YYYY-MM-DD HH:mm–HH:mm`, with "(next day)" after them when they pass midnight.
 */
export type ReportColumnType = "text" | "number" | "rate" | "date" | "dateTime" | "dateHours";

export type ReportColumn = {
    label: string;
    type: ReportColumnType;
    /** About how many characters the column needs: its width in a spreadsheet, its share of a PDF page */
    width: number;
};

export type ReportCell = string | number | null;

/** A row, `strong` when it sums the rows beneath it (a Ministry over its Positions). */
export type ReportRow = { cells: ReportCell[]; strong?: boolean };

export type ReportTable = {
    columns: ReportColumn[];
    rows: ReportRow[];
    /** So many columns that print needs a smaller type to fit them on a page (the Swap history) */
    dense?: boolean;
};

/** What a Report file says it is about: the Church, the Report and, one per line, its period and filters. */
export type ReportHeading = { church: string; title: string; lines: string[] };

/** A Service as the notice board prints it, in the viewer's words: its heading, then each Ministry's Positions and people. */
export type BoardService = {
    name: string;
    when: string;
    ministries: {
        name: string;
        positions: { name: string; coverage: string; people: { name: string; status: string; declined: boolean }[] }[];
    }[];
};

/** A Church Report as its files show it: what it is about, then its table; printed as a notice board when it has one. */
export type ReportDocument = {
    heading: ReportHeading;
    table: ReportTable;
    /** Schedules per period: its PDF groups the same rows by Service (`empty` says there is none) */
    board?: { services: BoardService[]; empty: string };
};

/** The heading of a Church Report's file: Church, Report, period, Ministries, Guests and (Swap history) its filters. */
function reportHeadingOf(
    kind: ReportKind,
    filters: {
        from: string;
        to: string;
        includeGuests: boolean;
        ministries: ReportMinistry[];
        outcome?: SwapHistoryRow["outcome"][];
        kind?: SwapHistoryRow["kind"][];
    },
    labels: ReportLabels,
    church: { name: string },
): ReportHeading {
    const list = (values: string[], none: string) => (values.length ? values.join(", ") : none);
    return {
        church: church.name,
        title: labels.reportTitle(kind),
        lines: [
            labels.filter("period", labels.range(labels.longDate(filters.from), labels.longDate(filters.to))),
            labels.filter(
                "ministries",
                list(
                    filters.ministries.map((ministry) => ministryOf(ministry, labels)),
                    labels.noMinistries,
                ),
            ),
            labels.guests(filters.includeGuests),
            ...(filters.outcome ? [labels.filter("outcomes", list(filters.outcome.map(labels.swapOutcome), labels.allOutcomes))] : []),
            ...(filters.kind ? [labels.filter("kinds", list(filters.kind.map(labels.swapKind), labels.allKinds))] : []),
        ],
    };
}

const column = (label: string, type: ReportColumnType, width: number): ReportColumn => ({ label, type, width });

/** Who a row is about: the person's name, or why they are not named (a folded row's too). */
function personOf(row: Pick<ParticipationRow, "person" | "removed">, labels: ReportLabels): string {
    if (row.person) return row.person.name;
    return row.removed ? labels.removedPerson : labels.awaitingConsent;
}

/** The marks of a person (Guest, Inactive), as one cell. */
function marksOf(person: { guest: boolean; inactive: boolean } | null, labels: ReportLabels): string {
    return [person?.guest && labels.guest, person?.inactive && labels.inactive].filter(Boolean).join("; ");
}

/** A Ministry by name, marked when deleted. */
const ministryOf = (ministry: { name: string; deleted: boolean }, labels: ReportLabels) =>
    ministry.deleted ? labels.deletedMinistry(ministry.name) : ministry.name;

/** Participation per Person: one row per person (and per folded row), in the Report's order. */
function participationTable(report: ParticipationReport, labels: ReportLabels): ReportTable {
    const columns = labels.participation;
    return {
        columns: [
            column(columns.person, "text", 32),
            column(columns.marks, "text", 20),
            column(columns.served, "number", 10),
            column(columns.confirmedUpcoming, "number", 14),
            column(columns.pendingOrNoResponse, "number", 14),
            column(columns.declined, "number", 10),
        ],
        rows: report.rows.map((row) => ({
            cells: [
                personOf(row, labels),
                marksOf(row.person, labels) || null,
                row.served,
                row.confirmedUpcoming,
                row.pendingOrNoResponse,
                row.declined,
            ],
        })),
    };
}

/** A rate as a percentage with at most one decimal; `null` when nobody was assigned. */
const percent = (rate: number | null): ReportCell => (rate === null ? null : Math.round(rate * 1000) / 10);

const frequencyCells = (row: FrequencyFigures): ReportCell[] => [
    row.services,
    row.target,
    row.filled,
    row.vacant,
    row.overTarget,
    row.confirmed,
    row.pending,
    row.declined,
    percent(row.confirmationRate),
    percent(row.declineRate),
];

/** Frequency per Ministry: one row per Ministry (no Position), then one per Position beneath it, in the Report's order. */
function frequencyTable(report: FrequencyReport, labels: ReportLabels): ReportTable {
    const columns = labels.frequency;
    return {
        columns: [
            column(columns.ministry, "text", 24),
            column(columns.position, "text", 20),
            column(columns.services, "number", 9),
            column(columns.target, "number", 8),
            column(columns.filled, "number", 10),
            column(columns.vacant, "number", 10),
            column(columns.overTarget, "number", 11),
            column(columns.confirmed, "number", 11),
            column(columns.pending, "number", 10),
            column(columns.declined, "number", 10),
            column(columns.confirmationRate, "rate", 14),
            column(columns.declineRate, "rate", 12),
        ],
        rows: report.ministries.flatMap((ministry) => {
            const name = ministryOf(ministry, labels);
            return [
                { cells: [name, null, ...frequencyCells(ministry)], strong: true },
                ...ministry.positions.map((position) => ({ cells: [name, position.name ?? labels.general, ...frequencyCells(position)] })),
            ];
        }),
    };
}

/** An instant as a local date and time (`YYYY-MM-DDTHH:mm`) in a time zone; `null` when there is none. */
function localInstant(iso: string | null, timeZone: string): string | null {
    if (iso === null) return null;
    return Temporal.Instant.from(iso).toZonedDateTimeISO(timeZone).toPlainDateTime().toString({ smallestUnit: "minute" });
}

/** Someone in one cell: their name with their marks, or "Removed person" / "Awaiting consent". */
function partyOf(party: ReportParty, labels: ReportLabels): string {
    const marks = marksOf(party.person, labels);
    return marks ? labels.withMarks(personOf(party, labels), marks) : personOf(party, labels);
}

/** An Assignment of a request: its Service, the Service's date and hours, and its Position. */
const assignmentCells = (assignment: SwapHistoryAssignment | null, labels: ReportLabels): ReportCell[] =>
    assignment
        ? [
              assignment.service.name,
              labels.serviceWhen(
                  assignment.service.localDate,
                  labels.hours(assignment.service.startTime, assignment.service.endTime, assignment.service.endsNextDay),
              ),
              assignment.positionName ?? labels.general,
          ]
        : [null, null, null];

/**
 * Swap history: one row per request, in the Report's order; request and answer instants in the Church's time zone. The
 * reason column only for a viewer allowed to read reasons.
 */
function swapHistoryTable(
    report: SwapHistoryReport,
    labels: ReportLabels,
    { timeZone, withReason }: { timeZone: string; withReason: boolean },
): ReportTable {
    const columns = labels.swaps;
    return {
        columns: [
            column(columns.requestedAt, "dateTime", 16),
            column(columns.kind, "text", 12),
            column(columns.outcome, "text", 12),
            column(columns.voidReason, "text", 22),
            column(columns.ministry, "text", 16),
            column(columns.requester, "text", 20),
            column(columns.requesterService, "text", 16),
            column(columns.requesterServiceDate, "dateHours", 18),
            column(columns.requesterPosition, "text", 12),
            column(columns.recipient, "text", 20),
            column(columns.targetService, "text", 16),
            column(columns.targetServiceDate, "dateHours", 18),
            column(columns.targetPosition, "text", 12),
            column(columns.resolvedAt, "dateTime", 16),
            ...(withReason ? [column(columns.reason, "text", 24)] : []),
        ],
        dense: true,
        rows: report.rows.map((row) => ({
            cells: [
                localInstant(row.requestedAt, timeZone),
                labels.swapKind(row.kind),
                labels.swapOutcome(row.outcome),
                row.voidReason ? labels.voidReason(row.voidReason) : null,
                ministryOf(row.ministry, labels),
                partyOf(row.requester, labels),
                ...assignmentCells(row.requesterAssignment, labels),
                partyOf(row.recipient, labels),
                ...assignmentCells(row.targetAssignment, labels),
                localInstant(row.resolvedAt, timeZone),
                ...(withReason ? [row.reason ?? null] : []),
            ],
        })),
    };
}

const serviceHours = (service: ScheduledService, labels: ReportLabels) =>
    labels.hours(service.startTime, service.endTime, service.endsNextDay);

/**
 * Schedules per period, flat: one row per Assignment with its Position's coverage; a Position nobody is assigned to, and
 * a cancelled Service, still get a row.
 */
function schedulesTable(report: SchedulesReport, labels: ReportLabels): ReportTable {
    const columns = labels.schedules;
    const nobody: ReportCell[] = [null, null, null];
    return {
        columns: [
            column(columns.date, "date", 11),
            column(columns.hours, "text", 14),
            column(columns.service, "text", 22),
            column(columns.ministry, "text", 20),
            column(columns.position, "text", 18),
            column(columns.target, "number", 8),
            column(columns.filled, "number", 11),
            column(columns.vacant, "number", 10),
            column(columns.overTarget, "number", 13),
            column(columns.person, "text", 28),
            column(columns.marks, "text", 18),
            column(columns.status, "text", 14),
        ],
        rows: report.services.flatMap((service): ReportRow[] => {
            const about = [service.localDate, serviceHours(service, labels), service.name];
            if (service.cancelled) {
                return [{ cells: [...about, null, null, null, null, null, null, null, null, labels.cancelledService] }];
            }
            return service.ministries.flatMap((ministry) =>
                ministry.positions.flatMap((position) => {
                    const place = [
                        ...about,
                        ministryOf(ministry, labels),
                        position.name ?? labels.general,
                        position.target,
                        position.filled,
                        position.vacant,
                        position.overTarget,
                    ];
                    if (!position.assignments.length) return [{ cells: [...place, ...nobody] }];
                    return position.assignments.map((assignment) => ({
                        cells: [
                            ...place,
                            personOf(assignment, labels),
                            marksOf(assignment.person, labels) || null,
                            labels.scheduledStatus(assignment.status),
                        ],
                    }));
                }),
            );
        }),
    };
}

/** Schedules per period as the notice board prints it. */
const boardOf = (report: SchedulesReport, labels: ReportLabels): BoardService[] =>
    report.services.map((service) => ({
        name: service.cancelled ? labels.withMarks(service.name, labels.cancelledService) : service.name,
        when: labels.when(
            labels.weekdayDate(service.localDate),
            labels.printedHours(service.startTime, service.endTime, service.endsNextDay),
        ),
        ministries: service.ministries.map((ministry) => ({
            name: ministryOf(ministry, labels),
            positions: ministry.positions.map((position) => ({
                name: position.name ?? labels.general,
                coverage: labels.coverage(position),
                people: position.assignments.map((assignment) => ({
                    name: partyOf(assignment, labels),
                    status: labels.scheduledStatus(assignment.status),
                    declined: assignment.status === "declined",
                })),
            })),
        })),
    }));

/** The Assignment history: one row per entry, newest Service first, its date and hours in the Service's time zone (named). */
export function assignmentHistoryTable(history: AssignmentHistory, labels: ReportLabels): ReportTable {
    const columns = labels.history;
    return {
        columns: [
            column(columns.church, "text", 24),
            column(columns.ministry, "text", 18),
            column(columns.service, "text", 18),
            column(columns.date, "date", 11),
            column(columns.hours, "text", 14),
            column(columns.timeZone, "text", 18),
            column(columns.position, "text", 14),
            column(columns.status, "text", 14),
        ],
        rows: history.entries.map((entry) => ({
            cells: [
                entry.church.deactivated ? labels.deactivatedChurch(entry.church.name) : entry.church.name,
                ministryOf(entry.ministry, labels),
                entry.service.name,
                entry.service.localDate,
                labels.hours(entry.service.startTime, entry.service.endTime, entry.service.endsNextDay),
                entry.service.timeZone,
                entry.positionName ?? labels.general,
                labels.historyStatus(entry.status),
            ],
        })),
    };
}

/** Schedules per period as its files show it: the notice board in print, a flat table in the others. */
export const schedulesDocument = (report: SchedulesReport, labels: ReportLabels, church: { name: string }): ReportDocument => ({
    heading: reportHeadingOf("schedules", report.filters, labels, church),
    table: schedulesTable(report, labels),
    board: { services: boardOf(report, labels), empty: labels.noSchedules },
});

/** Participation per Person as its files show it. */
export const participationDocument = (report: ParticipationReport, labels: ReportLabels, church: { name: string }): ReportDocument => ({
    heading: reportHeadingOf("participation", report.filters, labels, church),
    table: participationTable(report, labels),
});

/** Frequency per Ministry as its files show it. */
export const frequencyDocument = (report: FrequencyReport, labels: ReportLabels, church: { name: string }): ReportDocument => ({
    heading: reportHeadingOf("frequency", report.filters, labels, church),
    table: frequencyTable(report, labels),
});

/** The Swap history as its files show it, its instants in the Church's time zone, reasons only for who may read them. */
export const swapHistoryDocument = (
    report: SwapHistoryReport,
    labels: ReportLabels,
    { church, ...options }: { church: { name: string }; timeZone: string; withReason: boolean },
): ReportDocument => ({
    heading: reportHeadingOf("swaps", report.filters, labels, church),
    table: swapHistoryTable(report, labels, options),
});
