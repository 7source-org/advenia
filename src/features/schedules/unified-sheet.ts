import type { Content, TableCell } from "pdfmake/interfaces";
import { PDF_COLORS, renderPdf } from "@/lib/pdf";
import type { UnifiedSchedule } from "./schemas";
import {
    CONTENT_WIDTH,
    type PaperPosition,
    type Sheet,
    type SheetOptions,
    blankLine,
    documentOf,
    endedByVerse,
    paperPositions,
    titleOf,
} from "./sheet-document";
import type { SheetLabels } from "./sheet-labels";

// The Unified Schedule of a Service on paper: a card per Ministry, in two columns.

const COLUMN_GAP = 14;
const COLUMN_WIDTH = (CONTENT_WIDTH - COLUMN_GAP) / 2;
const CARD_PADDING = 9;
const CARD_BORDER = 0.6;
/** What a card's content takes of its column */
const CARD_WIDTH = COLUMN_WIDTH - 2 * (CARD_PADDING + CARD_BORDER);
const NAME_SIZE = 12;

type PaperMinistry = { name: string; positions: PaperPosition[] };

/** A Position's rows in a card, one per place, its name small over the first: where a card too long for a page may break. */
function positionRows({ name, names, blanks }: PaperPosition): TableCell[] {
    const places: Content[] = [
        ...names.map((text): Content => ({ text, fontSize: NAME_SIZE })),
        ...Array.from({ length: blanks }, () => blankLine(CARD_WIDTH, NAME_SIZE)),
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
                    widths: [CARD_WIDTH],
                    body: [[band], ...rows.flat().map((cell) => [cell])],
                },
                layout: {
                    hLineWidth: (index, node) => (index === 0 || index === node.table.body.length ? CARD_BORDER : 0),
                    vLineWidth: () => CARD_BORDER,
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

type UnifiedContent = Pick<UnifiedSchedule, "service" | "ministries">;

function unifiedSheet({ service, ministries }: UnifiedContent, labels: SheetLabels, church: string): Sheet {
    const when = labels.serviceWhen(service);
    const columns = inColumns(
        ministries.map(({ name, positions }) => ({ name, positions: paperPositions(positions, positions.length > 1, labels) })),
    );
    return {
        heading: [church, service.name, when].join(" · "),
        content: [
            { text: church, fontSize: 12, color: PDF_COLORS.muted },
            { text: service.name, fontSize: 28, bold: true },
            { text: when, fontSize: 14, color: PDF_COLORS.brand, margin: [0, 0, 0, 14] },
            {
                columns: columns.map((cards) => ({
                    width: COLUMN_WIDTH,
                    stack: cards.map((card, index) => cardOf(card, index === cards.length - 1)),
                })),
                columnGap: COLUMN_GAP,
            },
        ],
    };
}

/** The unified sheets of Services of a month, one after the other. */
export async function unifiedSheetsPdf(schedules: readonly UnifiedContent[], labels: SheetLabels, options: SheetOptions): Promise<Buffer> {
    const { name } = options.church;
    const sheets: Sheet[] = [];
    for (const schedule of schedules) {
        const verse = labels.verse("services", schedule.service.id);
        sheets.push(await endedByVerse(() => unifiedSheet(schedule, labels, name), verse, labels, options));
    }
    const month = labels.month(schedules[0]!.service.localDate.slice(0, 7));
    return renderPdf(documentOf(sheets, titleOf(sheets, name, month), labels, options));
}
