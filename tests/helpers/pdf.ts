import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * Reads a PDF back: each page's text in reading order (one space between pieces) and the fonts it embeds, by name
 * without the subset prefix (`ABCDEF+Outfit-Regular` → `Outfit-Regular`). Throws when the file does not parse.
 */
export async function readPdf(bytes: Uint8Array) {
    const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
    const document = await loading.promise;
    const pages: string[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
        const content = await (await document.getPage(number)).getTextContent();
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
    return { pages, fonts };
}
