import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { PDF_COLORS, renderPdf } from "@/lib/pdf";
import type { SheetPosition, UnifiedSchedule } from "./schemas";
import type { SheetLabels } from "./sheet-labels";

// The notice-board sheets: A4 portrait pages to print and pin, names only. Pure functions of a
// Schedule's content and its labels. A place nobody may be named in is a ruled line to write on, whatever the reason: a
// vacancy, a person awaiting Consent and a removed one look the same.

const PAGE_WIDTH = 595.28; // A4 portrait, in points
const MARGIN = 36;
const COLUMN_GAP = 14;
const COLUMN_WIDTH = (PAGE_WIDTH - 2 * MARGIN - COLUMN_GAP) / 2;
const CARD_PADDING = 9;
const NAME_SIZE = 12;
/** The ruled line of a blank place */
export const BLANK_LINE = PDF_COLORS.strongRule;
/** The heading repeated atop the pages after the first; few characters a line, so that capitals fit too */
const HEADING = { top: 20, fontSize: 9, lineHeight: 11.5, charactersPerLine: 70 };

/** A Position as the wall shows it: who is named, then how many blank lines. */
type PaperPosition = { name: string | null; names: string[]; blanks: number };
type PaperMinistry = { name: string; positions: PaperPosition[] };

/** What paper may say of a Position: people awaiting a Consent the Church requires stay unnamed, even to who may see them. */
function paperPosition({ name, people, vacancies }: SheetPosition): PaperPosition {
    const names = people.flatMap(({ person, awaitingConsent }) => (person && !awaitingConsent ? [person.name] : []));
    return { name, names, blanks: people.length - names.length + vacancies };
}

/** A Ministry on paper, its implicit Position named only beside others. */
function paperMinistry({ name, positions }: UnifiedSchedule["ministries"][number], labels: SheetLabels): PaperMinistry {
    return {
        name,
        positions: positions.map((position) => {
            const paper = paperPosition(position);
            return { ...paper, name: paper.name ?? (positions.length > 1 ? labels.implicitPosition : null) };
        }),
    };
}

const blankLine = (width: number): Content => ({
    canvas: [{ type: "line", x1: 0, y1: 17, x2: width, y2: 17, lineWidth: 0.7, lineColor: BLANK_LINE }],
    margin: [0, 0, 0, 3],
});

/** A Position's rows in a card, one per place, its name small over the first: where a card too long for a page may break. */
function positionRows({ name, names, blanks }: PaperPosition): TableCell[] {
    const places: Content[] = [
        ...names.map((text): Content => ({ text, fontSize: NAME_SIZE })),
        ...Array.from({ length: blanks }, () => blankLine(COLUMN_WIDTH - 2 * CARD_PADDING)),
    ];
    return places.map((place, index) =>
        name && index === 0 ? { stack: [{ text: name, color: PDF_COLORS.muted, fontSize: 9 }, place] } : place,
    );
}

/**
 * A Ministry's card: whole in its column when it fits on a page; when it does not, its name is repeated over the rest.
 * The last of a column has no space under it, which could spill over to a page of its own.
 */
function cardOf({ name, positions }: PaperMinistry, last: boolean): Content {
    const band: TableCell = { text: name, bold: true, fontSize: 13, color: PDF_COLORS.bandInk, fillColor: PDF_COLORS.band };
    const rows = positions.map(positionRows);
    // Space around each Position, none between its people; row 0 is the band
    const starts = new Set([0]);
    const ends = new Set([0]);
    let row = 0;
    for (const { length } of rows) {
        starts.add(row + 1);
        row += length;
        ends.add(row);
    }
    return {
        unbreakable: true,
        stack: [
            {
                table: {
                    headerRows: 1,
                    keepWithHeaderRows: 1,
                    dontBreakRows: true,
                    widths: ["*"],
                    body: [[band], ...rows.flat().map((cell) => [cell])],
                },
                layout: {
                    hLineWidth: (index, node) => (index === 0 || index === node.table.body.length ? 0.6 : 0),
                    vLineWidth: () => 0.6,
                    hLineColor: () => PDF_COLORS.rule,
                    vLineColor: () => PDF_COLORS.rule,
                    paddingLeft: () => CARD_PADDING,
                    paddingRight: () => CARD_PADDING,
                    paddingTop: (index) => (starts.has(index) ? 5 : 0),
                    paddingBottom: (index) => (ends.has(index) ? 5 : 0),
                },
            },
        ],
        margin: [0, 0, 0, last ? 0 : 12],
    };
}

/** About how tall a card is, to balance the columns: its lines, a long name counted as it wraps. */
function cardHeight({ name, positions }: PaperMinistry): number {
    const lines = (text: string, perLine: number) => Math.ceil(text.length / perLine);
    const body = positions.reduce(
        (sum, position) =>
            sum +
            10 +
            (position.name ? 12 * lines(position.name, 50) : 0) +
            position.names.reduce((height, person) => height + 17 * lines(person, 36), 0) +
            20 * position.blanks,
        0,
    );
    return 12 + 28 * lines(name, 32) + body;
}

/** The cards in two columns, each put in the shorter one in turn. */
function inColumns(ministries: readonly PaperMinistry[]): [PaperMinistry[], PaperMinistry[]] {
    const columns: [PaperMinistry[], PaperMinistry[]] = [[], []];
    const heights = [0, 0];
    for (const ministry of ministries) {
        const shorter = heights[1]! < heights[0]! ? 1 : 0;
        columns[shorter].push(ministry);
        heights[shorter]! += cardHeight(ministry);
    }
    return columns;
}

/** A sheet's pages: the Church and when it was generated at the foot of each, `heading` small atop every page but the first. */
function pagesOf(church: string, generated: string, heading: string, content: Content[]): TDocumentDefinitions {
    // pdfmake cuts a header at the top margin, the same on every page: as tall as the heading may wrap
    const headingHeight = Math.ceil(heading.length / HEADING.charactersPerLine) * HEADING.lineHeight;
    return {
        pageSize: "A4",
        pageOrientation: "portrait",
        pageMargins: [MARGIN, HEADING.top + headingHeight + 10, MARGIN, 44],
        info: { title: heading },
        header: (page) =>
            page === 1
                ? null
                : { text: heading, fontSize: HEADING.fontSize, color: PDF_COLORS.muted, margin: [MARGIN, HEADING.top, MARGIN, 0] },
        footer: () => ({
            columns: [
                { text: church, width: "*" },
                { text: `${generated} · Advenia`, width: "auto", alignment: "right" },
            ],
            columnGap: 12,
            fontSize: 8,
            color: PDF_COLORS.muted,
            margin: [MARGIN, 12, MARGIN, 0],
        }),
        content,
        defaultStyle: { fontSize: 10, lineHeight: 1.12, color: PDF_COLORS.ink },
    };
}

/** The Unified Schedule of a Service on paper: a card per Ministry, in two columns. */
export function unifiedSheetPdf(
    { service, ministries }: Pick<UnifiedSchedule, "service" | "ministries">,
    labels: SheetLabels,
    { church, generatedAt }: { church: { name: string; timeZone: string }; generatedAt: Date },
): Promise<Buffer> {
    const when = labels.serviceWhen(service);
    const columns = inColumns(ministries.map((ministry) => paperMinistry(ministry, labels)));
    return renderPdf(
        pagesOf(church.name, labels.generated(generatedAt, church.timeZone), [church.name, service.name, when].join(" · "), [
            { text: church.name, fontSize: 12, color: PDF_COLORS.muted },
            { text: service.name, fontSize: 28, bold: true },
            { text: when, fontSize: 14, color: PDF_COLORS.brand, margin: [0, 0, 0, 14] },
            {
                columns: columns.map((cards) => ({
                    width: "*",
                    stack: cards.map((card, index) => cardOf(card, index === cards.length - 1)),
                })),
                columnGap: COLUMN_GAP,
            },
        ]),
    );
}
