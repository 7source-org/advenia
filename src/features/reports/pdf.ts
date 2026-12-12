import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { renderPdf } from "@/lib/pdf";
import type { ReportLabels } from "./labels";
import type { ReportCell, ReportColumn, ReportDocument } from "./tables";

// The PDF renderer of the table Reports: a Report's table (./tables.ts) on landscape A4 pages, its
// header row repeated on every page, under the Church, Report, period and filters; each page names the Church, Report
// and period at its top and carries "page N of M" at its foot, in the viewer's language.

const PAGE_WIDTH = 841.89; // A4 landscape, in points
const MARGIN = 32;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
// The design system's light theme (src/app/theme.css): a PDF cannot read its CSS variables
const MUTED = "#56637e"; // --muted-foreground (ink-muted)
const RULE = "#e1e7f3"; // --border
const HEADER_FILL = "#e9effb"; // --muted (surface-subtle)
const INK = "#14254d"; // --foreground (ink)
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

/** A table Report on landscape A4 pages, in the viewer's language. */
export function reportPdf({ heading, table: { columns, rows, dense } }: ReportDocument, labels: ReportLabels): Promise<Buffer> {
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
        defaultStyle: { fontSize: dense ? 7 : 9, lineHeight: 1.15, color: INK },
    };
    return renderPdf(document);
}
