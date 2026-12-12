import { Readable } from "node:stream";
import { stringify } from "csv-stringify";
import type { ReportCell, ReportColumn, ReportTable } from "./tables";

// The CSV renderer: a Report's table (./tables.ts) as one flat row per entry, UTF-8 with a byte order
// mark (which spreadsheets need to read accented text) and translated headers.

/** A cell as CSV text: empty for none, a local date and time as `YYYY-MM-DD HH:mm`. */
function csvCell(cell: ReportCell, column: ReportColumn): string | number {
    if (cell === null) return "";
    return column.type === "dateTime" ? String(cell).replace("T", " ") : cell;
}

/** A Report's table (or the Assignment history's) as rows streamed through `csv-stringify`; a cell a spreadsheet would run as a formula (`=`, `+`, `-`, `@`) stays text. */
export function reportCsv({ columns, rows }: ReportTable): Readable {
    return Readable.from(
        (function* () {
            yield columns.map((column) => column.label);
            for (const row of rows) yield row.cells.map((cell, index) => csvCell(cell, columns[index]!));
        })(),
    ).pipe(stringify({ bom: true, escape_formulas: true }));
}
