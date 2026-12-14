import path from "node:path";
import pdfmake from "pdfmake";
import type { TDocumentDefinitions } from "pdfmake/interfaces";

// PDF files written on the server with pdfmake (layouts are document definitions, plain objects). Every PDF is set in
// Outfit, the design system's typeface, from static TTFs (src/fonts, SIL Open Font License): the app's variable font
// renders as Thin in PDF libraries. Outfit has no italics: an oblique cut of the Regular, made for the app
// (src/fonts/Outfit-Oblique.md), stands in. pdfmake may read only those files and never fetches a URL, so a document
// definition carrying a path or a link cannot reach the disk or the network.

// Read from the project root: `next.config.ts` traces them into the standalone build (`outputFileTracingIncludes`)
const FONT_DIRECTORY = path.join(process.cwd(), "src", "fonts");
const REGULAR = path.join(FONT_DIRECTORY, "Outfit-Regular.ttf");
const SEMIBOLD = path.join(FONT_DIRECTORY, "Outfit-SemiBold.ttf");
const OBLIQUE = path.join(FONT_DIRECTORY, "Outfit-Oblique.ttf");
const FONT_FILES = new Set([REGULAR, SEMIBOLD, OBLIQUE]);

pdfmake.setFonts({ Outfit: { normal: REGULAR, bold: SEMIBOLD, italics: OBLIQUE, bolditalics: SEMIBOLD } });
pdfmake.setLocalAccessPolicy((file) => FONT_FILES.has(path.resolve(file)));
pdfmake.setUrlAccessPolicy(() => false);

/** The design system's light theme (src/app/theme.css), whose CSS variables a PDF cannot read. */
export const PDF_COLORS = {
    ink: "#14254d", // --foreground (ink)
    muted: "#56637e", // --muted-foreground (ink-muted)
    brand: "#2457d6", // --primary
    band: "#dce6fb", // --secondary (primary-soft)
    bandInk: "#1a3f9e", // --secondary-foreground (primary-ink)
    subtle: "#e9effb", // --muted (surface-subtle)
    rule: "#e1e7f3", // --border
    strongRule: "#7f8aa4", // --input (border-strong)
} as const;

/** A document laid out and written in memory, in Outfit unless it says otherwise. */
export function renderPdf(document: TDocumentDefinitions): Promise<Buffer> {
    return pdfmake.createPdf({ ...document, defaultStyle: { font: "Outfit", ...document.defaultStyle } }).getBuffer();
}

/** How many pages a document takes, to choose a layout before writing it. Its own footer is left out. */
export async function pagesTaken(document: TDocumentDefinitions): Promise<number> {
    let taken = 0;
    const footer = (_page: number, pageCount: number) => {
        taken = pageCount;
        return null;
    };
    await renderPdf({ ...document, footer });
    return taken;
}
