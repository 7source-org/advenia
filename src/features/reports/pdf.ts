import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { renderPdf } from "@/lib/pdf";
import type { ReportLabels } from "./labels";
import type { FrequencyReport, ParticipationReport, SwapHistoryReport } from "./schemas";
import {
    type ReportCell,
    type ReportColumn,
    type ReportHeading,
    type ReportTable,
    frequencyTable,
    participationTable,
    reportHeadingOf,
    swapHistoryTable,
} from "./tables";

// PDF renderers of the table Reports: a Report's table (./tables.ts) on landscape A4 pages, its
// header row repeated on every page, under the Church, Report, period and filters; each page names the Church, Report
// and period at its top and carries "page N of M" at its foot, in the viewer's language.

const PAGE_WIDTH = 841.89; // A4 landscape, in points
const MARGIN = 32;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const MUTED = "#52525b";
const RULE = "#d4d4d8";
const HEADER_FILL = "#f4f4f5";
/** A cell's left and right padding: pdfmake adds it to the column widths */
const CELL_PADDING = 4;

/** A cell as the viewer reads it: numbers with their decimal separator, dates in their order, a dash for no rate. */
function pdfText(cell: ReportCell, column: ReportColumn, labels: ReportLabels): string {
    if (cell === null) return column.type === "rate" ? labels.noRate : "";
    if (typeof cell === "number") return labels.number(cell);
    if (column.type === "date") return labels.date(cell);
    if (column.type === "dateTime") return labels.dateTime(cell);
    return cell;
}

const isNumeric = (column: ReportColumn) => column.type === "number" || column.type === "rate";

function pdfOf(heading: ReportHeading, { columns, rows }: ReportTable, labels: ReportLabels): Promise<Buffer> {
    const totalWidth = columns.reduce((sum, column) => sum + column.width, 0);
    const header: TableCell[] = columns.map((column) => ({
        text: column.label,
        bold: true,
        alignment: isNumeric(column) ? "right" : "left",
    }));
    const body: TableCell[][] = rows.map((row) =>
        row.cells.map((cell, index) => ({
            text: pdfText(cell, columns[index]!, labels),
            bold: row.strong ?? false,
            alignment: isNumeric(columns[index]!) ? "right" : "left",
        })),
    );
    const [period] = heading.lines;
    const content: Content[] = [
        { text: heading.title, fontSize: 16, bold: true },
        { text: heading.church, fontSize: 11, margin: [0, 2, 0, 6] },
        ...heading.lines.map((line): Content => ({ text: line, fontSize: 9, color: MUTED })),
        {
            table: {
                headerRows: 1,
                dontBreakRows: true,
                widths: columns.map((column) => (column.width / totalWidth) * (CONTENT_WIDTH - columns.length * 2 * CELL_PADDING)),
                body: [header, ...body],
            },
            layout: {
                hLineWidth: (index, node) => (index === 0 || index === node.table.body.length ? 0 : 0.5),
                vLineWidth: () => 0,
                hLineColor: () => RULE,
                fillColor: (index) => (index === 0 ? HEADER_FILL : null),
                paddingLeft: () => CELL_PADDING,
                paddingRight: () => CELL_PADDING,
                paddingTop: () => 3,
                paddingBottom: () => 3,
            },
            margin: [0, 12, 0, 0],
        },
    ];
    const document: TDocumentDefinitions = {
        pageSize: "A4",
        pageOrientation: "landscape",
        pageMargins: [MARGIN, 48, MARGIN, 40],
        info: { title: `${heading.title} · ${heading.church}` },
        header: () => ({
            columns: [
                { text: heading.church, bold: true },
                { text: [heading.title, period].filter(Boolean).join(" · "), alignment: "right" },
            ],
            fontSize: 8,
            color: MUTED,
            margin: [MARGIN, 20, MARGIN, 0],
        }),
        footer: (page, pages) => ({
            text: labels.page(page, pages),
            alignment: "center",
            fontSize: 8,
            color: MUTED,
            margin: [0, 14, 0, 0],
        }),
        content,
        // The Swap history's many columns need a smaller type to fit the page
        defaultStyle: { fontSize: columns.length > 12 ? 7 : 9, lineHeight: 1.15 },
    };
    return renderPdf(document);
}

/** Participation per Person as PDF: one row per person (and per folded row), in the Report's order. */
export const participationPdf = (report: ParticipationReport, labels: ReportLabels, church: { name: string }) =>
    pdfOf(reportHeadingOf("participation", report.filters, labels, church), participationTable(report, labels), labels);

/** Frequency per Ministry as PDF: each Ministry's row (bold) above its Positions'. */
export const frequencyPdf = (report: FrequencyReport, labels: ReportLabels, church: { name: string }) =>
    pdfOf(reportHeadingOf("frequency", report.filters, labels, church), frequencyTable(report, labels), labels);

/** The Swap history as PDF: one row per request, its instants in the Church's time zone. */
export const swapHistoryPdf = (
    report: SwapHistoryReport,
    labels: ReportLabels,
    { church, ...options }: { church: { name: string }; timeZone: string; withReason: boolean },
) => pdfOf(reportHeadingOf("swaps", report.filters, labels, church), swapHistoryTable(report, labels, options), labels);
