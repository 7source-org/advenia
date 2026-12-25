import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { PDF_COLORS, renderPdf } from "@/lib/pdf";
import type { ReportLabels } from "./labels";
import type { BoardService, ReportCell, ReportColumn, ReportDocument, ReportHeading, ReportTable } from "./tables";

// The PDF renderer: a Report's table (./tables.ts) on landscape A4 pages, its header row repeated on
// every page, or Schedules per period's notice board on portrait ones, grouped by Service, under the Church, Report,
// period and filters; each page names the Church, Report and period at its top and carries "page N of M" at its foot, in
// the viewer's language.

const PAGE_WIDTH = 841.89; // A4 landscape, in points
const MARGIN = 32;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
/** A cell's left and right padding: pdfmake adds it to the column widths */
const CELL_PADDING = 4;

/** A cell as the viewer reads it: numbers with their decimal separator, dates with the month in letters, hours in their format, a dash for no rate. */
function pdfText(cell: ReportCell, column: ReportColumn, labels: ReportLabels): string {
    if (cell === null) return column.type === "rate" ? labels.noRate : "";
    if (typeof cell === "number") return labels.number(cell);
    if (column.type === "date") return labels.date(cell);
    if (column.type === "dateTime") return labels.dateTime(cell);
    if (column.type === "dateHours") {
        return cell
            .replace(/^\d{4}-\d{2}-\d{2}/, labels.date)
            .replace(/(\d{2}:\d{2})–(\d{2}:\d{2})/, (_hours, start: string, end: string) => labels.printedHours(start, end));
    }
    return cell;
}

const isNumeric = (column: ReportColumn) => column.type === "number" || column.type === "rate";

type Page = { orientation: "landscape" | "portrait"; fontSize: number };

/** A Report's pages: its heading on the first; on each, the Church, Report and period at the top and the page number at the foot. */
function pagesOf(heading: ReportHeading, body: Content[], { orientation, fontSize }: Page, labels: ReportLabels): TDocumentDefinitions {
    const [period] = heading.lines;
    return {
        pageSize: "A4",
        pageOrientation: orientation,
        pageMargins: [MARGIN, 48, MARGIN, 40],
        info: { title: `${heading.title} · ${heading.church}` },
        header: () => ({
            columns: [
                { text: heading.church, bold: true },
                { text: [heading.title, period].filter(Boolean).join(" · "), alignment: "right" },
            ],
            fontSize: 8,
            color: PDF_COLORS.muted,
            margin: [MARGIN, 20, MARGIN, 0],
        }),
        footer: (page, pages) => ({
            text: labels.page(page, pages),
            alignment: "center",
            fontSize: 8,
            color: PDF_COLORS.muted,
            margin: [0, 14, 0, 0],
        }),
        content: [
            { text: heading.title, fontSize: 16, bold: true },
            { text: heading.church, fontSize: 11, margin: [0, 2, 0, 6] },
            ...heading.lines.map((line): Content => ({ text: line, fontSize: 9, color: PDF_COLORS.muted })),
            ...body,
        ],
        defaultStyle: { fontSize, lineHeight: 1.15, color: PDF_COLORS.ink },
    };
}

/** A Report's table across the page, its header row repeated on every page. */
function tableOf({ columns, rows }: ReportTable, labels: ReportLabels): Content {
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
    return {
        table: {
            headerRows: 1,
            dontBreakRows: true,
            widths: columns.map((column) => (column.width / totalWidth) * (CONTENT_WIDTH - columns.length * 2 * CELL_PADDING)),
            body: [header, ...body],
        },
        layout: {
            hLineWidth: (index, node) => (index === 0 || index === node.table.body.length ? 0 : 0.5),
            vLineWidth: () => 0,
            hLineColor: () => PDF_COLORS.rule,
            fillColor: (index) => (index === 0 ? PDF_COLORS.subtle : null),
            paddingLeft: () => CELL_PADDING,
            paddingRight: () => CELL_PADDING,
            paddingTop: () => 3,
            paddingBottom: () => 3,
        },
        margin: [0, 12, 0, 0],
    };
}

/** The most people in one row of the notice board: a row never splits across pages, so it must fit well within one. */
const ROW_PEOPLE = 20;

/** A row of the notice board across both its columns. */
const boardLine = (cell: TableCell): TableCell[] => [{ ...(cell as object), colSpan: 2 } as TableCell, {}];

/**
 * A Service of the notice board: its heading, then each Ministry's Positions with their people beside them. It is kept
 * whole on one page when it fits; when it does not, its heading is repeated on every page it runs onto. A Position with
 * many people takes several rows, named on each, so its people never go without its name on another page.
 */
function boardServiceOf(service: BoardService): Content {
    const ministryRows = new Set<number>();
    const body: TableCell[][] = [
        boardLine({
            stack: [
                { text: service.name, bold: true, fontSize: 12 },
                { text: service.when, fontSize: 9 },
            ],
        }),
    ];
    for (const ministry of service.ministries) {
        ministryRows.add(body.length);
        body.push(boardLine({ text: ministry.name, bold: true, margin: [0, 3, 0, 0] }));
        for (const position of ministry.positions) {
            for (let first = 0; first === 0 || first < position.people.length; first += ROW_PEOPLE) {
                body.push([
                    first === 0
                        ? { stack: [position.name, { text: position.coverage, fontSize: 8, color: PDF_COLORS.muted }] }
                        : position.name,
                    {
                        stack: position.people.slice(first, first + ROW_PEOPLE).map(({ name, status, declined }) => ({
                            columns: [
                                { text: name, width: "*" },
                                { text: status, width: 80, alignment: "right" },
                            ],
                            columnGap: 8,
                            color: declined ? PDF_COLORS.muted : PDF_COLORS.ink,
                        })),
                    },
                ]);
            }
        }
    }
    return {
        unbreakable: true,
        stack: [
            {
                // The heading stays with the first Ministry and its first Position
                table: { headerRows: 1, keepWithHeaderRows: 2, dontBreakRows: true, widths: [170, "*"], body },
                layout: {
                    hLineWidth: (index) => (index <= 1 || ministryRows.has(index - 1) ? 0 : 0.5),
                    vLineWidth: () => 0,
                    hLineColor: () => PDF_COLORS.rule,
                    fillColor: (index) => (index === 0 ? PDF_COLORS.subtle : null),
                    paddingLeft: () => 6,
                    paddingRight: () => 6,
                    paddingTop: () => 3,
                    paddingBottom: () => 3,
                },
            },
        ],
        margin: [0, 12, 0, 0],
    };
}

/**
 * A Report as PDF in the viewer's language: its table on landscape A4 pages or, for one with a notice board (Schedules
 * per period), its Services on portrait ones.
 */
export function reportPdf({ heading, table, board }: ReportDocument, labels: ReportLabels): Promise<Buffer> {
    if (!board)
        return renderPdf(pagesOf(heading, [tableOf(table, labels)], { orientation: "landscape", fontSize: table.dense ? 7 : 9 }, labels));
    const body: Content[] = board.services.length ? board.services.map(boardServiceOf) : [{ text: board.empty, margin: [0, 16, 0, 0] }];
    return renderPdf(pagesOf(heading, body, { orientation: "portrait", fontSize: 10 }, labels));
}
