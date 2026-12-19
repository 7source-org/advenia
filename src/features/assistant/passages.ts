import { unzipSync } from "fflate";
import { SaxesParser } from "saxes";
import { getFile } from "@/lib/storage";
import { ApiError } from "@/lib/api/errors";

export type Passage = { content: string; page: number | null; section: string | null };

// UTF-8 byte length is a conservative upper bound for byte-based tokenizers.
/** A document an embedding model cannot hold: a character past its context, or more passages than an index keeps. */
export class UnsplittableError extends Error {}

export function chunks(passages: Passage[], limit: number) {
    const result: Passage[] = [];
    for (const passage of passages) {
        let content = "",
            bytes = 0;
        for (const character of passage.content) {
            const size = Buffer.byteLength(character);
            if (size > limit) throw new UnsplittableError("Embedding context too small");
            if (bytes + size > limit) {
                result.push({ ...passage, content });
                content = "";
                bytes = 0;
            }
            content += character;
            bytes += size;
        }
        if (content.trim()) result.push({ ...passage, content });
    }
    if (!result.length || result.length > 5000) throw new UnsplittableError("Invalid document length");
    return result;
}

const invalid = () => ApiError.badRequest("Use a text PDF, DOCX, Markdown or TXT document", "AI_DOCUMENT_INVALID");

export async function documentBytes(key: string) {
    const file = await getFile(key);
    if (!file || !file.size || file.size > 10 * 1024 * 1024) throw invalid();
    const bytes = Buffer.from(await new Response(file.body).arrayBuffer());
    if (bytes.subarray(0, 5).toString() === "%PDF-") return { kind: "pdf" as const, bytes };
    if (bytes.readUInt8(0) === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4) {
        if (!bytes.includes("word/document.xml") || !bytes.includes("[Content_Types].xml")) throw invalid();
        return { kind: "docx" as const, bytes };
    }
    const text = new TextDecoder("utf-8", { fatal: true });
    try {
        const value = text.decode(bytes);
        if (!value.trim() || /[\p{Cc}]/u.test(value.replace(/[\t\r\n]/g, "")) || /^\s*<(?:\?xml|svg|html|!doctype)/i.test(value))
            throw invalid();
    } catch {
        throw invalid();
    }
    return { kind: "text" as const, bytes };
}

function docx(bytes: Buffer) {
    const document = "word/document.xml";
    const xml = unzipSync(bytes, { filter: (entry) => entry.name === document && entry.originalSize <= 8 * 1024 * 1024 })[document];
    if (!xml) throw invalid();
    const parser = new SaxesParser();
    const parts: string[] = [];
    let reading = false;
    parser.on("doctype", () => {
        throw invalid();
    });
    parser.on("opentag", (tag) => {
        reading = tag.name === "w:t";
    });
    parser.on("text", (value) => {
        if (reading) parts.push(value);
    });
    parser.on("closetag", (tag) => {
        reading = false;
        if (tag.name === "w:p") parts.push("\n");
    });
    parser.write(new TextDecoder().decode(xml)).close();
    return parts.join("");
}

export async function extract(key: string): Promise<Passage[]> {
    const { kind, bytes } = await documentBytes(key);
    const result: Passage[] = [];
    if (kind === "pdf") {
        const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
        const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
        try {
            const pdf = await loading.promise;
            if (pdf.numPages > 500) throw invalid();
            for (let page = 1; page <= pdf.numPages; page++) {
                const text = await (await pdf.getPage(page)).getTextContent();
                const content = text.items
                    .flatMap((item) => ("str" in item ? [item.str] : []))
                    .join(" ")
                    .trim();
                if (content) result.push({ content, page, section: null });
            }
        } finally {
            await loading.destroy();
        }
    } else result.push(...sections(kind === "docx" ? docx(bytes) : bytes.toString("utf8")));
    return result;
}

/** Markdown-style text split at its headings, each part cited by its heading. */
export function sections(text: string): Passage[] {
    return text.split(/(?=^#{1,6} +)/m).flatMap((part) => {
        const heading = part.match(/^#{1,6} +(.+)/)?.[1];
        return part.trim() ? [{ section: heading?.trim() ?? null, page: null, content: part.trim() }] : [];
    });
}
