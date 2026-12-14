import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { StandaloneVerse } from "@/features/welcome-phrases/schemas";
import { PDF_COLORS, pagesTaken } from "@/lib/pdf";
import type { SheetPosition } from "./schemas";
import type { SheetLabels } from "./sheet-labels";

// What the notice-board sheets share: A4 portrait pages to print and pin, names only. Pure
// functions of a Schedule's content and its labels. A place nobody may be named in is a ruled line to write on, whatever
// the reason: a vacancy, a person awaiting Consent and a removed one look the same. A Bible verse ends each sheet that
// has room for it.

const PAGE_WIDTH = 595.28; // A4 portrait, in points
const MARGIN = 36;
/** The width between the margins. Columns in it have fixed widths: pdfmake widens a `*` one to its longest word. */
export const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
/** The ruled line of a blank place */
export const BLANK_LINE = PDF_COLORS.strongRule;
/** The heading repeated atop the pages after the first; few characters a line, so that capitals fit too */
const HEADING = { top: 20, fontSize: 9, lineHeight: 11.5, charactersPerLine: 70 };

/** A Position as the wall shows it: who is named, then how many blank lines. */
export type PaperPosition = { name: string | null; names: string[]; blanks: number };

/** What paper may say of a Position: people awaiting a Consent the Church requires stay unnamed, even to who may see them. */
function paperPosition({ name, people, vacancies }: SheetPosition): PaperPosition {
    const names = people.flatMap(({ person, awaitingConsent }) => (person && !awaitingConsent ? [person.name] : []));
    return { name, names, blanks: people.length - names.length + vacancies };
}

/** Positions on paper, the implicit one named only beside others (`others`: whether the sheet has any). */
export const paperPositions = (positions: readonly SheetPosition[], others: boolean, labels: SheetLabels): PaperPosition[] =>
    positions.map((position) => {
        const paper = paperPosition(position);
        return { ...paper, name: paper.name ?? (others ? labels.implicitPosition : null) };
    });

/** A line to write a name on, as tall as a name of this size. */
export const blankLine = (width: number, size: number): Content => ({
    canvas: [{ type: "line", x1: 0, y1: size * 1.4, x2: width, y2: size * 1.4, lineWidth: 0.7, lineColor: BLANK_LINE }],
    margin: [0, 0, 0, 3],
});

/** One sheet of a file: its content, and the heading repeated small atop each of its pages but the first. */
export type Sheet = { heading: string; content: Content[] };
export type SheetOptions = { church: { name: string; timeZone: string }; generatedAt: Date };

/** Sheets in one file, each starting on a page of its own, the Church and when it was generated at the foot of every page. */
export function documentOf(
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

/** How many pages a sheet takes, alone or in a file with others. */
export const pagesOf = (sheet: Sheet, labels: SheetLabels, options: SheetOptions) =>
    pagesTaken(documentOf([sheet], sheet.heading, labels, options));

const verseContent = ({ text, reference }: StandaloneVerse): Content => ({
    unbreakable: true,
    stack: [
        {
            text: [
                { text, italics: true, fontSize: 12 },
                { text: `  ${reference}`, fontSize: 9, color: PDF_COLORS.muted },
            ],
            alignment: "center",
        },
    ],
    margin: [24, 20, 24, 0],
});

/**
 * A sheet ended by a verse when that takes no more pages than the sheet alone, and the sheet alone otherwise. `build`
 * makes it anew each time: laying a document out changes it.
 */
export async function endedByVerse(build: () => Sheet, verse: StandaloneVerse, labels: SheetLabels, options: SheetOptions): Promise<Sheet> {
    const withVerse = (): Sheet => {
        const { heading, content } = build();
        return { heading, content: [...content, verseContent(verse)] };
    };
    const pages = await pagesOf(withVerse(), labels, options);
    // On a single page it cost none, whatever the sheet alone takes
    return pages === 1 || pages === (await pagesOf(build(), labels, options)) ? withVerse() : build();
}

/** A file's title: its only sheet's heading, or the Church and the month of them all. */
export const titleOf = (sheets: readonly Sheet[], church: string, month: string) =>
    sheets.length === 1 ? sheets[0]!.heading : `${church} · ${month}`;
