import writeXlsxFile, { type Cell, type Row } from "write-excel-file/node";
import type { ReportLabels } from "./labels";
import type { FrequencyReport, ParticipationReport, SwapHistoryReport } from "./schemas";
import {
    type ReportCell,
    type ReportColumnType,
    type ReportHeading,
    type ReportTable,
    frequencyTable,
    participationTable,
    reportHeadingOf,
    swapHistoryTable,
} from "./tables";

// xlsx renderers: a Report's table (./tables.ts) as one sheet written in memory (the one-year period
// bounds it), under the Church, Report, period and filters; the bold header row frozen with them; dates as dates and
// numbers as numbers. Text cells are never formulas, so names need no escaping.

/** A sheet name: at most 31 characters, none of `\ / ? * [ ] :` (Excel refuses them). */
const sheetNameOf = (title: string) => title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31);

/** A local date (and time) as the instant a spreadsheet shows at that wall time: it has no time zone. */
const wallClockOf = (local: string) => new Date(`${local.length === 10 ? `${local}T00:00` : local}:00Z`);

const FORMATS: Partial<Record<ReportColumnType, string>> = { rate: "0.0", date: "yyyy-mm-dd", dateTime: "yyyy-mm-dd hh:mm" };

function xlsxCell(cell: ReportCell, type: ReportColumnType, strong: boolean): Cell {
    if (cell === null) return null;
    const style = { ...(strong && { fontWeight: "bold" as const }), ...(FORMATS[type] && { format: FORMATS[type] }) };
    if (typeof cell === "number") return { value: cell, type: Number, ...style };
    if (type === "date" || type === "dateTime") return { value: wallClockOf(cell), type: Date, ...style };
    return { value: cell, type: String, ...style };
}

/** One sheet: the heading lines, a blank row, the bold header row (frozen with everything above it), then the rows. */
function xlsxOf(heading: ReportHeading, { columns, rows }: ReportTable): Promise<Buffer> {
    const headingRows: Row[] = [
        [{ value: heading.church, type: String, fontWeight: "bold" }],
        [{ value: heading.title, type: String, fontWeight: "bold" }],
        ...heading.lines.map((line): Row => [{ value: line, type: String }]),
        [],
    ];
    const header: Row = columns.map((column) => ({ value: column.label, type: String, fontWeight: "bold" }));
    const body = rows.map((row): Row => row.cells.map((cell, index) => xlsxCell(cell, columns[index]!.type, row.strong ?? false)));
    return writeXlsxFile([...headingRows, header, ...body], {
        sheet: sheetNameOf(heading.title),
        columns: columns.map((column) => ({ width: column.width })),
        stickyRowsCount: headingRows.length + 1,
    }).toBuffer();
}

/** Participation per Person as xlsx: one row per person (and per folded row), in the Report's order. */
export const participationXlsx = (report: ParticipationReport, labels: ReportLabels, church: { name: string }) =>
    xlsxOf(reportHeadingOf("participation", report.filters, labels, church), participationTable(report, labels));

/** Frequency per Ministry as xlsx: each Ministry's row (bold) above its Positions', rates as percentages. */
export const frequencyXlsx = (report: FrequencyReport, labels: ReportLabels, church: { name: string }) =>
    xlsxOf(reportHeadingOf("frequency", report.filters, labels, church), frequencyTable(report, labels));

/** The Swap history as xlsx: one row per request, its instants as dates and times in the Church's time zone. */
export const swapHistoryXlsx = (
    report: SwapHistoryReport,
    labels: ReportLabels,
    { church, ...options }: { church: { name: string }; timeZone: string; withReason: boolean },
) => xlsxOf(reportHeadingOf("swaps", report.filters, labels, church), swapHistoryTable(report, labels, options));
