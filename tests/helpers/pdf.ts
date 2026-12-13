import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * Reads a PDF back: each page's text in reading order (one space between pieces) and the fonts it embeds, by name
 * without the subset prefix (`ABCDEF+Outfit-Regular` → `Outfit-Regular`). `strokes` counts each page's drawn lines by
 * colour (`#rrggbb`), `sizes` is each text's font size in points, by its piece. Throws when the file does not parse.
 */
export async function readPdf(bytes: Uint8Array) {
    const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
    const document = await loading.promise;
    const pages: string[] = [];
    const strokes: Record<string, number>[] = [];
    const sizes: Record<string, number> = {};
    for (let number = 1; number <= document.numPages; number += 1) {
        const page = await document.getPage(number);
        const { fnArray, argsArray } = await page.getOperatorList();
        const drawn: Record<string, number> = {};
        let color = "#000000";
        fnArray.forEach((operation, index) => {
            const [first] = argsArray[index] ?? [];
            if (operation === OPS.setStrokeRGBColor) color = String(first);
            // pdf.js folds a stroked path into the operation that builds it
            else if (operation === OPS.constructPath && first === OPS.stroke) drawn[color] = (drawn[color] ?? 0) + 1;
        });
        strokes.push(drawn);
        const content = await page.getTextContent();
        for (const item of content.items) if ("str" in item && item.str) sizes[item.str] = Number(item.height.toFixed(2));
        pages.push(
            content.items
                .map((item) => ("str" in item ? item.str : ""))
                .join(" ")
                .replace(/\s+/g, " ")
                .trim(),
        );
    }
    await loading.destroy();
    const raw = Buffer.from(bytes).toString("latin1");
    const fonts = [...new Set([...raw.matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([\w-]+)/g)].map(([, name]) => name!))].sort();
    return { pages, fonts, strokes, sizes };
}
