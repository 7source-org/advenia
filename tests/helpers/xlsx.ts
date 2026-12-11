import { strFromU8, unzipSync } from "fflate";

/** A cell read back from an xlsx file: its value, how the file typed it, and its style. */
export type XlsxCell = {
    /** Text, a number, or (`date`) the local date and time it shows, `YYYY-MM-DDTHH:mm` */
    value: string | number;
    type: "string" | "number" | "date";
    bold: boolean;
    /** The number format, when the cell has one */
    format?: string;
};

const unescapeXml = (text: string) =>
    text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** The 0-based column of a cell reference (`A1` → 0, `AB7` → 27). */
const columnOf = (reference: string) =>
    [...reference.replace(/\d+$/, "")].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;

/** An Excel date serial (days since 1899-12-30) as the local date and time it shows. */
const dateOf = (serial: number) => new Date(Math.round((serial - 25569) * 86_400) * 1000).toISOString().slice(0, 16);

/**
 * Reads the first sheet of an xlsx file back, as a spreadsheet would show it: its name, frozen rows, column widths and
 * every row's cells (`null` for an empty one), each with its type and style.
 */
export function readXlsx(bytes: Uint8Array) {
    const files = unzipSync(bytes);
    const text = (name: string) => (files[name] ? strFromU8(files[name]) : "");
    const strings = [...text("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, item]) =>
        unescapeXml([...item!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(([, part]) => part).join("")),
    );
    const styles = text("xl/styles.xml");
    const formats = new Map(
        [...styles.matchAll(/<numFmt [^>]*\/>/g)].map(([tag]) => [attribute(tag, "numFmtId")!, unescapeXml(attribute(tag, "formatCode")!)]),
    );
    const fonts = [...(/<fonts[^>]*>([\s\S]*?)<\/fonts>/.exec(styles)?.[1] ?? "").matchAll(/<font>([\s\S]*?)<\/font>|<font\/>/g)].map(
        ([, font]) => /<b\/>/.test(font ?? ""),
    );
    const cellStyles = [...(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "").matchAll(/<xf\b[^>]*>/g)].map(([tag]) => ({
        bold: fonts[Number(attribute(tag, "fontId") ?? 0)] ?? false,
        format: formats.get(attribute(tag, "numFmtId") ?? ""),
    }));
    const sheet = text("xl/worksheets/sheet1.xml");
    const pane = /<pane\b[^>]*>/.exec(sheet)?.[0] ?? "";
    const rows: (XlsxCell | null)[][] = [];
    for (const [, number, body] of sheet.matchAll(/<row r="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
        const row: (XlsxCell | null)[] = [];
        for (const [, tag, content] of (body ?? "").matchAll(/(<c\b[^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const style = cellStyles[Number(attribute(tag!, "s") ?? 0)] ?? { bold: false };
            const raw = /<v>([\s\S]*?)<\/v>/.exec(content ?? "")?.[1] ?? /<t[^>]*>([\s\S]*?)<\/t>/.exec(content ?? "")?.[1];
            const type = attribute(tag!, "t");
            const isDate = type !== "s" && type !== "inlineStr" && /[yd]/.test(style.format ?? "");
            row[columnOf(attribute(tag!, "r")!)] = {
                value:
                    type === "s"
                        ? strings[Number(raw)]!
                        : type === "inlineStr" || type === "str"
                          ? unescapeXml(raw ?? "")
                          : isDate
                            ? dateOf(Number(raw))
                            : Number(raw),
                type: type === "s" || type === "inlineStr" || type === "str" ? "string" : isDate ? "date" : "number",
                bold: style.bold,
                ...(style.format && { format: style.format }),
            };
        }
        rows[Number(number) - 1] = Array.from(row, (cell) => cell ?? null);
    }
    return {
        sheetName: unescapeXml(attribute(/<sheet\b[^>]*>/.exec(text("xl/workbook.xml"))?.[0] ?? "", "name") ?? ""),
        frozenRows: pane.includes('state="frozen"') ? Number(attribute(pane, "ySplit") ?? 0) : 0,
        columnWidths: [...sheet.matchAll(/<col\b[^>]*>/g)].map(([tag]) => Number(attribute(tag, "width"))),
        rows: Array.from(rows, (row) => row ?? []),
    };
}

/** The values of a row read back, `null` for an empty cell. */
export const valuesOf = (row: readonly (XlsxCell | null)[] | undefined) => (row ?? []).map((cell) => cell?.value ?? null);
