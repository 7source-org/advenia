import { z } from "zod";
import { ApiError } from "@/lib/api/errors";

// Optimistic concurrency with ETag / If-Match, derived from `updatedAt`:
// GET returns `ETag: "<updatedAt ms>"`; the client sends it back in `If-Match` on PATCH; the service only updates
// when the row still has that `updatedAt` — otherwise 412 STALE_RESOURCE (someone else changed it meanwhile).

export const etagOf = (updatedAt: Date) => `"${updatedAt.getTime()}"`;

/** `If-Match` of the request as the expected `updatedAt` (undefined when absent — the update is unconditional). */
export function expectedVersion(request: Request): Date | undefined {
    const header = request.headers.get("if-match");
    if (!header || header === "*") return undefined;
    const ms = Number(header.replace(/^W\//, "").replaceAll('"', ""));
    if (!Number.isFinite(ms)) throw ApiError.badRequest("If-Match must be an ETag returned by this API", "INVALID_IF_MATCH");
    return new Date(ms);
}

/** Keep consecutive versions distinct, even when the writes fall in the same millisecond. */
export const nextUpdatedAt = (previous: Date) => new Date(Math.max(Date.now(), previous.getTime() + 1));

export const recordVersionSchema = z.iso.datetime().transform((value) => new Date(value));
