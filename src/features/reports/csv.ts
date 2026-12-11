import { Readable } from "node:stream";
import { stringify } from "csv-stringify";
import type { ReportLabels } from "./labels";
import type { FrequencyFigures, FrequencyReport, ParticipationReport, ParticipationRow } from "./schemas";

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

/** The marks of a person, as one cell. */
function marksOf(row: ParticipationRow, labels: ReportLabels): string {
    return [row.person?.guest && labels.guest, row.person?.inactive && labels.inactive].filter(Boolean).join("; ");
}

/** Participation per Person: one row per person (and per folded row), in the Report's order. */
export function participationCsv(report: ParticipationReport, labels: ReportLabels): Readable {
    const columns = labels.participation;
    return csvOf(
        [columns.person, columns.marks, columns.served, columns.confirmedUpcoming, columns.pendingOrNoResponse, columns.declined],
        report.rows.map((row) => [
            personOf(row, labels),
            marksOf(row, labels),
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
            const name = ministry.deleted ? `${ministry.name} (${labels.deleted})` : ministry.name;
            return [
                [name, "", ...frequencyCells(ministry)],
                ...ministry.positions.map((position) => [name, position.name ?? labels.general, ...frequencyCells(position)]),
            ];
        }),
    );
}
