import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { renderPdf } from "@/lib/pdf";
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
// The design system's light theme (src/app/theme.css): a PDF cannot read its CSS variables
const INK = "#14254d"; // --foreground (ink)
const MUTED = "#56637e"; // --muted-foreground (ink-muted)
const BRAND = "#2457d6"; // --primary
const BAND = "#dce6fb"; // --secondary (primary-soft)
const BAND_INK = "#1a3f9e"; // --secondary-foreground (primary-ink)
const RULE = "#e1e7f3"; // --border
/** The ruled line of a blank place */
export const BLANK_LINE = "#7f8aa4"; // --input (border-strong)
/** The most places in one row of a card: a row never splits across pages, so it must fit well within one */
const ROW_PLACES = 20;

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

/** A Position's rows in a card: its name small over its places, named again on each row when they take several. */
function positionRows({ name, names, blanks }: PaperPosition): TableCell[][] {
    const places: Content[] = [
        ...names.map((text): Content => ({ text, fontSize: NAME_SIZE })),
        ...Array.from({ length: blanks }, () => blankLine(COLUMN_WIDTH - 2 * CARD_PADDING)),
    ];
    const rows: TableCell[][] = [];
    for (let first = 0; first < places.length; first += ROW_PLACES) {
        rows.push([{ stack: [...(name ? [{ text: name, color: MUTED, fontSize: 9 }] : []), ...places.slice(first, first + ROW_PLACES)] }]);
    }
    return rows;
}

/** A Ministry's card: whole in its column when it fits on a page; when it does not, its name is repeated over the rest. */
function cardOf({ name, positions }: PaperMinistry): Content {
    const band: TableCell = { text: name, bold: true, fontSize: 13, color: BAND_INK, fillColor: BAND };
    return {
        unbreakable: true,
        stack: [
            {
                table: {
                    headerRows: 1,
                    keepWithHeaderRows: 1,
                    dontBreakRows: true,
                    widths: ["*"],
                    body: [[band], ...positions.flatMap(positionRows)],
                },
                layout: {
                    hLineWidth: (index, node) => (index === 0 || index === node.table.body.length ? 0.6 : 0),
                    vLineWidth: () => 0.6,
                    hLineColor: () => RULE,
                    vLineColor: () => RULE,
                    paddingLeft: () => CARD_PADDING,
                    paddingRight: () => CARD_PADDING,
                    paddingTop: () => 5,
                    paddingBottom: () => 5,
                },
            },
        ],
        margin: [0, 0, 0, 12],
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
    return {
        pageSize: "A4",
        pageOrientation: "portrait",
        pageMargins: [MARGIN, 42, MARGIN, 44],
        info: { title: heading },
        header: (page) => (page === 1 ? null : { text: heading, fontSize: 9, color: MUTED, margin: [MARGIN, 20, MARGIN, 0] }),
        footer: () => ({
            columns: [
                { text: church, width: "*" },
                { text: `${generated} · Advenia`, width: "auto", alignment: "right" },
            ],
            columnGap: 12,
            fontSize: 8,
            color: MUTED,
            margin: [MARGIN, 12, MARGIN, 0],
        }),
        content,
        defaultStyle: { fontSize: 10, lineHeight: 1.12, color: INK },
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
            { text: church.name, fontSize: 12, color: MUTED },
            { text: service.name, fontSize: 28, bold: true },
            { text: when, fontSize: 14, color: BRAND, margin: [0, 0, 0, 14] },
            { columns: columns.map((cards) => ({ width: "*", stack: cards.map(cardOf) })), columnGap: COLUMN_GAP },
        ]),
    );
}
