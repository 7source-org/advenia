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
