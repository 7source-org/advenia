import { Readable } from "node:stream";

/**
 * An image shown in the page (a picture, a photo), served inline: only for images whose type was judged by their
 * content when stored, at a URL that carries their version, so the browser caches it until it changes.
 */
export function imageResponse(image: { body: ReadableStream; contentType: string; size?: number }) {
    return new Response(image.body, {
        headers: {
            "Content-Type": image.contentType,
            ...(image.size !== undefined && { "Content-Length": String(image.size) }),
            // Safe to cache, but only in the browser: a new image comes at a new URL
            "Cache-Control": "private, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
            // Even if a file slipped through validation, it can never run as a document
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    });
}

/** A file the app writes, sent as an attachment. */
export type DownloadFile = { body: ReadableStream; contentType: string; fileName: string };

/** A file written by the app, whole or as a stream, as its download. */
export const downloadOf = (content: Buffer | Readable, contentType: string, fileName: string): DownloadFile => ({
    // The web stream type of node:stream/web and the global one are the same object at runtime
    body: Readable.toWeb(content instanceof Readable ? content : Readable.from([content])) as ReadableStream,
    contentType,
    fileName,
});

/**
 * Response that streams a stored file to the client. Always an attachment, never rendered: an uploaded HTML or SVG
 * must not run on our domain. `private, no-store`: files are personal data.
 */
export function fileResponse(file: { body: ReadableStream; contentType: string; size?: number; fileName: string }) {
    return new Response(file.body, {
        headers: {
            "Content-Type": file.contentType,
            ...(file.size !== undefined && { "Content-Length": String(file.size) }),
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    });
}
