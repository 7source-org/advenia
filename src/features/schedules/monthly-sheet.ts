import type { Content, TableCell } from "pdfmake/interfaces";
import { PDF_COLORS, renderPdf } from "@/lib/pdf";
import type { MonthlySchedule } from "./schemas";
import {
    CONTENT_WIDTH,
    type PaperPosition,
    type Sheet,
    type SheetOptions,
    blankLine,
    documentOf,
    endedByVerse,
    pagesOf,
    paperPositions,
    titleOf,
} from "./sheet-document";
import type { SheetLabels } from "./sheet-labels";

// The Monthly Schedule of a Ministry on paper: an agenda, a row per Service.

/** The agenda's columns, in points: the day, the Service and, in each half of the rest, a Position's name beside its people. */
const AGENDA = { day: 44, service: 118, position: { least: 62, most: 84 }, gap: 8, rowSpace: 7 };
const HALF_WIDTH = (CONTENT_WIDTH - AGENDA.day - AGENDA.service - 3 * AGENDA.gap) / 2;
/** The space between a Position's name and its people */
const NAME_GAP = 4;
/** How much larger than its smallest the type may be, when the month still fits on a page: the largest first */
const LARGER_TYPE = [1.3, 1.2, 1.1];

type PaperService = { day: string; weekday: string; name: string; hours: string; positions: PaperPosition[] };

/** The type sizes of an agenda, at a scale: at 1, the smallest a sheet is ever printed in. */
const agendaType = (scale: number) => ({ day: 24 * scale, weekday: 8 * scale, service: 11 * scale, small: 9 * scale, person: 10 * scale });

/** About how wide a text is on one line, in points. */
const textWidth = (text: string, size: number) => [...text].reduce((sum, letter) => sum + (/\p{Lu}/u.test(letter) ? 0.72 : 0.58), 0) * size;

/** About how wide the longest word of these texts is: one wider than its column is broken. */
const widestWord = (texts: readonly string[], size: number) =>
    Math.max(0, ...texts.flatMap((text) => text.split(/\s+/)).map((word) => textWidth(word, size)));

/** How a month is set at a scale: the width its Positions' names take, and whether every word fits in its column. */
function agendaSetting(services: readonly PaperService[], scale: number) {
    const type = agendaType(scale);
    const positions = services.flatMap((service) => service.positions);
    const label =
        widestWord(
            positions.map(({ name }) => name ?? ""),
            type.small,
        ) + NAME_GAP;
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

/**
 * A Position in blocks one under the other, its name beside the first: all its places in that one or, in rows that may
 * part between pages (`parting`), a block for each place after as many as the lines its name may take.
 */
function positionBlocks(
    { name, names, blanks }: PaperPosition,
    { scale, label }: AgendaSetting,
    width: number,
    parting: boolean,
): Content[] {
    const type = agendaType(scale);
    const placeWidth = width - (name ? label : 0);
    const places: Content[] = [
        ...names.map((text): Content => ({ text, fontSize: type.person })),
        ...Array.from({ length: blanks }, () => blankLine(Math.min(placeWidth, HALF_WIDTH), type.person)),
    ];
    const nameWidth = label - NAME_GAP;
    const nameLines = name ? Math.ceil((textWidth(name, type.small) / nameWidth) * 1.3) : 1;
    const beside = parting ? nameLines : places.length;
    const blocks = [places.slice(0, beside), ...places.slice(beside).map((place) => [place])];
    return blocks.map((stack, index) =>
        name
            ? {
                  columns: [
                      { text: index === 0 ? name : "", width: nameWidth, fontSize: type.small, color: PDF_COLORS.muted },
                      { stack, width: placeWidth },
                  ],
                  columnGap: NAME_GAP,
              }
            : { stack },
    );
}

/** A Service's Positions in two columns, in turn; a single one takes the width of both. */
function agendaColumns(
    positions: readonly PaperPosition[],
    setting: AgendaSetting,
    parting: boolean,
): { width: number; stack: Content[] }[] {
    const halves = positions.length > 1 ? [0, 1] : [0];
    const width = halves.length > 1 ? HALF_WIDTH : 2 * HALF_WIDTH + AGENDA.gap;
    return halves.map((half) => ({
        width,
        stack: positions.filter((_, index) => index % 2 === half).flatMap((position) => positionBlocks(position, setting, width, parting)),
    }));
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
                    ...agendaColumns(service.positions, setting, false),
                ] as Content[],
                columnGap: gap,
            },
        ],
        margin: [0, first ? 0 : rowSpace, 0, 0],
    };
}

const ruleAbove = (): Content => ({
    canvas: [{ type: "line", x1: 0, y1: 0, x2: CONTENT_WIDTH, y2: 0, lineWidth: 0.6, lineColor: PDF_COLORS.rule }],
    margin: [0, 0, 0, AGENDA.rowSpace],
});

/** A Service longer than a page: its places in rows that may part, under its day and name on each page. */
function brokenAgendaRow(service: PaperService, setting: AgendaSetting, first: boolean): Content {
    const columns = agendaColumns(service.positions, setting, true);
    const rows = Array.from({ length: Math.max(...columns.map(({ stack }) => stack.length)) }, (_, index) =>
        columns.map(({ stack }): TableCell => stack[index] ?? ""),
    );
    return {
        table: {
            headerRows: 1,
            keepWithHeaderRows: 1,
            dontBreakRows: true,
            widths: [AGENDA.day, AGENDA.service, ...columns.map(({ width }) => width)],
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
    const fitsOnePage = async (measured: Sheet) => (await pagesOf(measured, labels, options)) === 1;
    // Added once the type is chosen, which it never makes smaller
    const verse = labels.verse("schedules", `${ministry.ministryId}|${month}`);

    for (const scale of LARGER_TYPE) {
        const { setting, wordsFit } = agendaSetting(rows, scale);
        // Built anew each time: laying a document out changes it
        const whole = () => sheet(rows.map((row, index) => agendaRow(row, setting, index === 0)));
        if (wordsFit && (await fitsOnePage(whole()))) return endedByVerse(whole, verse, labels, options);
    }
    const { setting } = agendaSetting(rows, 1);
    const rowBuilders: (typeof agendaRow)[] = [];
    for (const row of rows) {
        const whole = surelyFits(row) || (await fitsOnePage({ heading, content: [agendaRow(row, setting, false)] }));
        rowBuilders.push(whole ? agendaRow : brokenAgendaRow);
    }
    return endedByVerse(() => sheet(rows.map((row, index) => rowBuilders[index]!(row, setting, index === 0))), verse, labels, options);
}

/** The monthly sheets of Ministries, of one month, one after the other. */
export async function monthlySheetsPdf(schedules: readonly MonthlyContent[], labels: SheetLabels, options: SheetOptions): Promise<Buffer> {
    const sheets: Sheet[] = [];
    for (const schedule of schedules) sheets.push(await monthlySheet(schedule, labels, options));
    return renderPdf(documentOf(sheets, titleOf(sheets, options.church.name, labels.month(schedules[0]!.month)), labels, options));
}
