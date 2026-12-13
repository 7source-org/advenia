import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { PDF_COLORS, pagesTaken, renderPdf } from "@/lib/pdf";
import type { MonthlySchedule, SheetPosition, UnifiedSchedule } from "./schemas";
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

/** Positions on paper, the implicit one named only beside others (`others`: whether the sheet has any). */
const paperPositions = (positions: readonly SheetPosition[], others: boolean, labels: SheetLabels): PaperPosition[] =>
    positions.map((position) => {
        const paper = paperPosition(position);
        return { ...paper, name: paper.name ?? (others ? labels.implicitPosition : null) };
    });

/** A line to write a name on, as tall as a name of this size. */
const blankLine = (width: number, size = NAME_SIZE): Content => ({
    canvas: [{ type: "line", x1: 0, y1: size * 1.4, x2: width, y2: size * 1.4, lineWidth: 0.7, lineColor: BLANK_LINE }],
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

/** One sheet of a file: its content, and the heading repeated small atop each of its pages but the first. */
type Sheet = { heading: string; content: Content[] };
type SheetOptions = { church: { name: string; timeZone: string }; generatedAt: Date };

/** Sheets in one file, each starting on a page of its own, the Church and when it was generated at the foot of every page. */
function documentOf(
    sheets: readonly Sheet[],
    title: string,
    labels: SheetLabels,
    { church, generatedAt }: SheetOptions,
): TDocumentDefinitions {
    const generated = labels.generated(generatedAt, church.timeZone);
    // The page each sheet starts on: pdfmake asks for the headers in page order, again from page 1 if it lays out anew
    const starts: number[] = [];
    return {
        pageSize: "A4",
        pageOrientation: "portrait",
        info: { title },
        footer: () => ({
            columns: [
                { text: church.name, width: "*" },
                { text: `${generated} · Advenia`, width: "auto", alignment: "right" },
            ],
            columnGap: 12,
            fontSize: 8,
            color: PDF_COLORS.muted,
            margin: [MARGIN, 12, MARGIN, 0],
        }),
        content: sheets.map(({ heading, content }, index) => {
            // pdfmake cuts a header at the top margin, the same on every page: as tall as the heading may wrap
            const headingHeight = Math.ceil(heading.length / HEADING.charactersPerLine) * HEADING.lineHeight;
            return {
                section: content,
                pageMargins: [MARGIN, HEADING.top + headingHeight + 10, MARGIN, 44],
                header: (page: number) => {
                    if (page === 1) starts.length = 0;
                    starts[index] ??= page;
                    if (page === starts[index]) return null;
                    return { text: heading, fontSize: HEADING.fontSize, color: PDF_COLORS.muted, margin: [MARGIN, HEADING.top, MARGIN, 0] };
                },
            };
        }),
        defaultStyle: { fontSize: 10, lineHeight: 1.12, color: PDF_COLORS.ink },
    };
}

/** A file's title: its only sheet's heading, or the Church and the month of them all. */
const titleOf = (sheets: readonly Sheet[], church: string, month: string) =>
    sheets.length === 1 ? sheets[0]!.heading : `${church} · ${month}`;

/** The Unified Schedule of a Service on paper: a card per Ministry, in two columns. */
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
                    width: "*",
                    stack: cards.map((card, index) => cardOf(card, index === cards.length - 1)),
                })),
                columnGap: COLUMN_GAP,
            },
        ],
    };
}

type UnifiedContent = Pick<UnifiedSchedule, "service" | "ministries">;

/** The unified sheets of Services of a month, one after the other. */
export function unifiedSheetsPdf(schedules: readonly UnifiedContent[], labels: SheetLabels, options: SheetOptions): Promise<Buffer> {
    const { name } = options.church;
    const sheets = schedules.map((schedule) => unifiedSheet(schedule, labels, name));
    const month = labels.month(schedules[0]!.service.localDate.slice(0, 7));
    return renderPdf(documentOf(sheets, titleOf(sheets, name, month), labels, options));
}

// ── Monthly Schedule ─────────────────────────────────────────────────────────

/** The agenda's columns, in points: the day, the Service and, in each half of the rest, a Position's name beside its people. */
const AGENDA = { day: 44, service: 118, position: { least: 62, most: 84 }, gap: 8, rowSpace: 7 };
const HALF_WIDTH = (PAGE_WIDTH - 2 * MARGIN - AGENDA.day - AGENDA.service - 3 * AGENDA.gap) / 2;
/** How much larger than its smallest the type may be, when the month still fits on a page: the largest first */
const LARGER_TYPE = [1.3, 1.2, 1.1];

type PaperService = { day: string; weekday: string; name: string; hours: string; positions: PaperPosition[] };

/** The type sizes of an agenda, at a scale: at 1, the smallest a sheet is ever printed in. */
const agendaType = (scale: number) => ({ day: 24 * scale, weekday: 8 * scale, service: 11 * scale, small: 9 * scale, person: 10 * scale });

/** About how wide the longest word of these texts is, in points: pdfmake breaks one wider than its column. */
const widestWord = (texts: readonly string[], size: number) =>
    size *
    Math.max(
        0,
        ...texts
            .flatMap((text) => text.split(/\s+/))
            .map((word) => [...word].reduce((sum, letter) => sum + (/\p{Lu}/u.test(letter) ? 0.72 : 0.58), 0)),
    );

/** How a month is set at a scale: the width its Positions' names take, and whether every word fits in its column. */
function agendaSetting(services: readonly PaperService[], scale: number) {
    const type = agendaType(scale);
    const positions = services.flatMap((service) => service.positions);
    const label =
        widestWord(
            positions.map(({ name }) => name ?? ""),
            type.small,
        ) + 4;
    const width = Math.min(Math.max(label, AGENDA.position.least), AGENDA.position.most);
    const wordsFit =
        label <= width &&
        widestWord(
            positions.flatMap(({ names }) => names),
            type.person,
        ) <=
            HALF_WIDTH - width &&
        widestWord(
            services.map(({ name }) => name),
            type.service,
        ) <= AGENDA.service;
    return { setting: { scale, label: width }, wordsFit };
}
type AgendaSetting = ReturnType<typeof agendaSetting>["setting"];

const dayCell = ({ day, weekday }: PaperService, scale: number): Content => {
    const type = agendaType(scale);
    return {
        stack: [
            { text: day, fontSize: type.day, bold: true, color: PDF_COLORS.brand, lineHeight: 0.95 },
            { text: weekday, fontSize: type.weekday, color: PDF_COLORS.muted },
        ],
    };
};

const serviceCell = ({ name, hours }: PaperService, scale: number): Content => {
    const type = agendaType(scale);
    return {
        stack: [
            { text: name, fontSize: type.service, bold: true },
            { text: hours, fontSize: type.small, color: PDF_COLORS.muted },
        ],
    };
};

/** A Position's places, one per line; its name, when it has one, is beside the first. */
function placeLines({ name, names, blanks }: PaperPosition, { scale, label }: AgendaSetting, width: number): Content[] {
    const type = agendaType(scale);
    const places: Content[] = [
        ...names.map((text): Content => ({ text, fontSize: type.person })),
        ...Array.from({ length: blanks }, () => blankLine(Math.min(width, HALF_WIDTH) - (name ? label : 0), type.person)),
    ];
    if (!name) return places;
    return places.map((place, index) => ({
        columns: [
            { text: index === 0 ? name : "", width: label - 4, fontSize: type.small, color: PDF_COLORS.muted },
            { stack: [place], width: "*" },
        ],
        columnGap: 4,
    }));
}

/** A Service's Positions in two columns, in turn; a single one takes the width of both. */
function agendaColumns(positions: readonly PaperPosition[], setting: AgendaSetting): Content[][] {
    const halves = positions.length > 1 ? [0, 1] : [0];
    const width = halves.length > 1 ? HALF_WIDTH : 2 * HALF_WIDTH + AGENDA.gap;
    return halves.map((half) =>
        positions.filter((_, index) => index % 2 === half).flatMap((position) => placeLines(position, setting, width)),
    );
}

/** A Service's row, whole on its page; a thin rule parts it from the one above. */
function agendaRow(service: PaperService, setting: AgendaSetting, first: boolean): Content {
    const { day, service: name, gap, rowSpace } = AGENDA;
    return {
        unbreakable: true,
        stack: [
            ...(first ? [] : [ruleAbove()]),
            {
                columns: [
                    { ...(dayCell(service, setting.scale) as object), width: day },
                    { ...(serviceCell(service, setting.scale) as object), width: name },
                    ...agendaColumns(service.positions, setting).map((stack) => ({ stack, width: "*" })),
                ] as Content[],
                columnGap: gap,
            },
        ],
        margin: [0, first ? 0 : rowSpace, 0, 0],
    };
}

const ruleAbove = (): Content => ({
    canvas: [{ type: "line", x1: 0, y1: 0, x2: PAGE_WIDTH - 2 * MARGIN, y2: 0, lineWidth: 0.6, lineColor: PDF_COLORS.rule }],
    margin: [0, 0, 0, AGENDA.rowSpace],
});

/** A Service longer than a page: its places in rows that may part, under its day and name on each page. */
function brokenAgendaRow(service: PaperService, setting: AgendaSetting, first: boolean): Content {
    const columns = agendaColumns(service.positions, setting);
    const rows = Array.from({ length: Math.max(...columns.map(({ length }) => length)) }, (_, index) =>
        columns.map((places): TableCell => places[index] ?? ""),
    );
    return {
        table: {
            headerRows: 1,
            keepWithHeaderRows: 1,
            dontBreakRows: true,
            widths: [AGENDA.day, AGENDA.service, ...columns.map(() => "*")],
            body: [
                [dayCell(service, setting.scale) as TableCell, serviceCell(service, setting.scale) as TableCell, ...columns.map(() => "")],
                ...rows.map((row) => ["", "", ...row]),
            ],
        },
        layout: {
            hLineWidth: (index) => (index === 0 && !first ? 0.6 : 0),
            vLineWidth: () => 0,
            hLineColor: () => PDF_COLORS.rule,
            paddingLeft: () => 0,
            paddingRight: (index, node) => (index === node.table.body[0]!.length - 1 ? 0 : AGENDA.gap),
            paddingTop: (index) => (index === 0 && !first ? AGENDA.rowSpace : 0),
            paddingBottom: () => 0,
        },
        margin: [0, first ? 0 : AGENDA.rowSpace, 0, 0],
    };
}

/**
 * Whether a Service surely fits on a page: its lines, every text counted as if it wrapped at a few letters, are far
 * fewer than a page holds. One that may not is measured.
 */
function surelyFits({ name, positions }: PaperService) {
    const lines = (text: string) => Math.ceil(text.length / 6);
    const places = positions.flatMap((position) => [lines(position.name ?? ""), position.blanks * 2, ...position.names.map(lines)]);
    return lines(name) + places.reduce((sum, count) => sum + count, 0) <= 45;
}

type MonthlyContent = Pick<MonthlySchedule, "month" | "ministry" | "services">;

/** The Monthly Schedule of a Ministry on paper: an agenda, a row per Service, in the largest type one page allows. */
async function monthlySheet({ month, ministry, services }: MonthlyContent, labels: SheetLabels, options: SheetOptions): Promise<Sheet> {
    const church = options.church.name;
    const others = new Set(services.flatMap(({ positions }) => positions.map(({ positionId }) => positionId))).size > 1;
    const rows = services.map(({ service, positions }): PaperService => ({
        day: String(Number(service.localDate.slice(8))),
        weekday: labels.weekday(service.localDate),
        name: service.name,
        hours: labels.serviceHours(service),
        positions: paperPositions(positions, others, labels),
    }));
    const heading = [church, ministry.name, labels.month(month)].join(" · ");
    const sheet = (agenda: Content[]): Sheet => ({
        heading,
        content: [
            { text: `${church} · ${labels.month(month)}`, fontSize: 12, color: PDF_COLORS.muted },
            { text: ministry.name, fontSize: 28, bold: true, margin: [0, 0, 0, 12] },
            ...agenda,
        ],
    });
    const fitsOnePage = async (measured: Sheet) => (await pagesTaken(documentOf([measured], heading, labels, options))) === 1;

    for (const scale of LARGER_TYPE) {
        const { setting, wordsFit } = agendaSetting(rows, scale);
        // Built anew each time: laying a document out changes it
        const whole = () => sheet(rows.map((row, index) => agendaRow(row, setting, index === 0)));
        if (wordsFit && (await fitsOnePage(whole()))) return whole();
    }
    const { setting } = agendaSetting(rows, 1);
    const agenda: Content[] = [];
    for (const [index, row] of rows.entries()) {
        const whole = surelyFits(row) || (await fitsOnePage({ heading, content: [agendaRow(row, setting, false)] }));
        agenda.push(whole ? agendaRow(row, setting, index === 0) : brokenAgendaRow(row, setting, index === 0));
    }
    return sheet(agenda);
}

/** The monthly sheets of Ministries, of one month, one after the other. */
export async function monthlySheetsPdf(schedules: readonly MonthlyContent[], labels: SheetLabels, options: SheetOptions): Promise<Buffer> {
    const sheets: Sheet[] = [];
    for (const schedule of schedules) sheets.push(await monthlySheet(schedule, labels, options));
    return renderPdf(documentOf(sheets, titleOf(sheets, options.church.name, labels.month(schedules[0]!.month)), labels, options));
}
