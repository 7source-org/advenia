import { Readable } from "node:stream";
import { Temporal } from "@js-temporal/polyfill";
import { stringify } from "csv-stringify";
import type { ReportLabels } from "./labels";
import type {
    AssignmentHistory,
    FrequencyFigures,
    FrequencyReport,
    ParticipationReport,
    ParticipationRow,
    SwapHistoryAssignment,
    SwapHistoryParty,
    SwapHistoryReport,
} from "./schemas";

// CSV renderers: pure functions of a Report's rows and the viewer's labels, one flat row per entry,
// UTF-8 with a byte order mark (which spreadsheets need to read accented text) and translated headers.

type Cell = string | number;

/** Rows streamed through `csv-stringify`; a cell a spreadsheet would run as a formula (`=`, `+`, `-`, `@`) stays text. */
function csvOf(header: readonly string[], rows: Iterable<readonly Cell[]>): Readable {
    return Readable.from(
        (function* () {
            yield header;
            yield* rows;
        })(),
    ).pipe(stringify({ bom: true, escape_formulas: true }));
}

/** Who a Participation row is about: the person's name, or the folded row's. */
function personOf(row: ParticipationRow, labels: ReportLabels): string {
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
export function participationCsv(report: ParticipationReport, labels: ReportLabels): Readable {
    const columns = labels.participation;
    return csvOf(
        [columns.person, columns.marks, columns.served, columns.confirmedUpcoming, columns.pendingOrNoResponse, columns.declined],
        report.rows.map((row) => [
            personOf(row, labels),
            marksOf(row.person, labels),
            row.served,
            row.confirmedUpcoming,
            row.pendingOrNoResponse,
            row.declined,
        ]),
    );
}

/** A rate as a percentage with at most one decimal; empty when nobody was assigned. */
const percent = (rate: number | null): Cell => (rate === null ? "" : Math.round(rate * 1000) / 10);

const frequencyCells = (row: FrequencyFigures): Cell[] => [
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
export function frequencyCsv(report: FrequencyReport, labels: ReportLabels): Readable {
    const columns = labels.frequency;
    return csvOf(
        [
            columns.ministry,
            columns.position,
            columns.services,
            columns.target,
            columns.filled,
            columns.vacant,
            columns.overTarget,
            columns.confirmed,
            columns.pending,
            columns.declined,
            columns.confirmationRate,
            columns.declineRate,
        ],
        report.ministries.flatMap((ministry) => {
            const name = ministryOf(ministry, labels);
            return [
                [name, "", ...frequencyCells(ministry)],
                ...ministry.positions.map((position) => [name, position.name ?? labels.general, ...frequencyCells(position)]),
            ];
        }),
    );
}

/** An instant as `YYYY-MM-DD HH:mm` in a time zone; empty when there is none. */
function localInstant(iso: string | null, timeZone: string): string {
    if (iso === null) return "";
    const local = Temporal.Instant.from(iso).toZonedDateTimeISO(timeZone).toPlainDateTime();
    return `${local.toPlainDate().toString()} ${local.toPlainTime().toString({ smallestUnit: "minute" })}`;
}

/** A party of a request: their name with their marks, or "Removed person" / "Awaiting consent". */
function partyOf(party: SwapHistoryParty, labels: ReportLabels): string {
    if (!party.person) return party.removed ? labels.removedPerson : labels.awaitingConsent;
    const marks = marksOf(party.person, labels);
    return marks ? labels.withMarks(party.person.name, marks) : party.person.name;
}

/** An Assignment of a request: its Service, the Service's date and hours, and its Position. */
const assignmentCells = (assignment: SwapHistoryAssignment | null, labels: ReportLabels): Cell[] =>
    assignment
        ? [
              assignment.service.name,
              labels.serviceWhen(
                  assignment.service.localDate,
                  labels.hours(assignment.service.startTime, assignment.service.endTime, assignment.service.endsNextDay),
              ),
              assignment.positionName ?? labels.general,
          ]
        : ["", "", ""];

/**
 * Swap history: one row per request, in the Report's order; request and answer instants in the Church's time zone. The
 * reason column only for a viewer allowed to read reasons.
 */
export function swapHistoryCsv(
    report: SwapHistoryReport,
    labels: ReportLabels,
    { timeZone, withReason }: { timeZone: string; withReason: boolean },
): Readable {
    const columns = labels.swaps;
    return csvOf(
        [
            columns.requestedAt,
            columns.kind,
            columns.outcome,
            columns.voidReason,
            columns.ministry,
            columns.requester,
            columns.requesterService,
            columns.requesterServiceDate,
            columns.requesterPosition,
            columns.recipient,
            columns.targetService,
            columns.targetServiceDate,
            columns.targetPosition,
            columns.resolvedAt,
            ...(withReason ? [columns.reason] : []),
        ],
        report.rows.map((row) => [
            localInstant(row.requestedAt, timeZone),
            labels.swapKind(row.kind),
            labels.swapOutcome(row.outcome),
            row.voidReason ? labels.voidReason(row.voidReason) : "",
            ministryOf(row.ministry, labels),
            partyOf(row.requester, labels),
            ...assignmentCells(row.requesterAssignment, labels),
            partyOf(row.recipient, labels),
            ...assignmentCells(row.targetAssignment, labels),
            localInstant(row.resolvedAt, timeZone),
            ...(withReason ? [row.reason ?? ""] : []),
        ]),
    );
}

/** The Assignment history: one row per entry, newest Service first, its date and hours in the Service's time zone (named). */
export function assignmentHistoryCsv(history: AssignmentHistory, labels: ReportLabels): Readable {
    const columns = labels.history;
    return csvOf(
        [
            columns.church,
            columns.ministry,
            columns.service,
            columns.date,
            columns.hours,
            columns.timeZone,
            columns.position,
            columns.status,
        ],
        history.entries.map((entry) => [
            entry.church.deactivated ? labels.deactivatedChurch(entry.church.name) : entry.church.name,
            ministryOf(entry.ministry, labels),
            entry.service.name,
            entry.service.localDate,
            labels.hours(entry.service.startTime, entry.service.endTime, entry.service.endsNextDay),
            entry.service.timeZone,
            entry.positionName ?? labels.general,
            labels.historyStatus(entry.status),
        ]),
    );
}
