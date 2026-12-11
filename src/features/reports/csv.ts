import { Readable } from "node:stream";
import { stringify } from "csv-stringify";
import type { ReportLabels } from "./labels";
import type { AssignmentHistory, FrequencyReport, ParticipationReport, SwapHistoryReport } from "./schemas";
import {
    type ReportCell,
    type ReportColumn,
    type ReportTable,
    assignmentHistoryTable,
    frequencyTable,
    participationTable,
    swapHistoryTable,
} from "./tables";

// CSV renderers: a Report's table (./tables.ts) as one flat row per entry, UTF-8 with a byte order
// mark (which spreadsheets need to read accented text) and translated headers.

/** A cell as CSV text: empty for none, a local date and time as `YYYY-MM-DD HH:mm`. */
function csvCell(cell: ReportCell, column: ReportColumn): string | number {
    if (cell === null) return "";
    return column.type === "dateTime" ? String(cell).replace("T", " ") : cell;
}

/** Rows streamed through `csv-stringify`; a cell a spreadsheet would run as a formula (`=`, `+`, `-`, `@`) stays text. */
function csvOf({ columns, rows }: ReportTable): Readable {
    return Readable.from(
        (function* () {
            yield columns.map((column) => column.label);
            for (const row of rows) yield row.cells.map((cell, index) => csvCell(cell, columns[index]!));
        })(),
    ).pipe(stringify({ bom: true, escape_formulas: true }));
}

/** Participation per Person: one row per person (and per folded row), in the Report's order. */
export const participationCsv = (report: ParticipationReport, labels: ReportLabels): Readable => csvOf(participationTable(report, labels));

/** Frequency per Ministry: one row per Ministry (no Position), then one per Position beneath it, in the Report's order. */
export const frequencyCsv = (report: FrequencyReport, labels: ReportLabels): Readable => csvOf(frequencyTable(report, labels));

/** Swap history: one row per request, in the Report's order, its instants in the Church's time zone. */
export const swapHistoryCsv = (
    report: SwapHistoryReport,
    labels: ReportLabels,
    options: { timeZone: string; withReason: boolean },
): Readable => csvOf(swapHistoryTable(report, labels, options));

/** The Assignment history: one row per entry, newest Service first. */
export const assignmentHistoryCsv = (history: AssignmentHistory, labels: ReportLabels): Readable =>
    csvOf(assignmentHistoryTable(history, labels));
