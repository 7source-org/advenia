import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ApiError } from "@/lib/api/errors";
import { db } from "@/lib/db";

// Idempotency-Key (IETF draft, same idea as Stripe): an integration that retries a POST/PATCH/DELETE after a timeout
// sends the same key and gets the first response back instead of creating a duplicate.
// Keys are scoped per caller and kept for 24 hours (cleaned by the maintenance job).

export const IDEMPOTENCY_HEADER = "idempotency-key";
export const IDEMPOTENCY_TTL_HOURS = 24;

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Headers that change what a request asks for, so part of what makes it the same request. */
const REQUEST_HEADERS = ["content-type", "content-encoding", "if-match", "if-none-match", "if-unmodified-since"];

/** Headers that describe the stored response. Cookies, CORS and request ids belong to each request: never replayed. */
const REPLAY_HEADERS = [
    "cache-control",
    "content-type",
    "content-encoding",
    "content-language",
    "content-disposition",
    "etag",
    "expires",
    "last-modified",
    "location",
    "retry-after",
];

/** `idempotencyKey.body`: the response as sent, in base64 since it may not be text; null without a body (a 204). */
type StoredResponse = { bodyBase64: string | null; headers: Record<string, string> };

type Claim = { id: string } | { replay: NextResponse };

/**
 * Registers the key before running the handler. Returns `replay` when the same request was already answered.
 * Returns null when the request doesn't use idempotency (no header, or a read).
 */
export async function claimIdempotencyKey(request: Request, scope: string): Promise<Claim | null> {
    const key = request.headers.get(IDEMPOTENCY_HEADER);
    if (!key || !MUTATING.has(request.method)) return null;
    if (key.length > 255) throw ApiError.badRequest("Idempotency-Key must have at most 255 characters", "INVALID_IDEMPOTENCY_KEY");

    // The concrete URL, not the route's pattern: the same body sent to another resource is another request
    const { pathname, search } = new URL(request.url);
    const target = JSON.stringify([request.method, pathname, search, ...REQUEST_HEADERS.map((name) => request.headers.get(name))]);
    const body = Buffer.from(await request.clone().arrayBuffer());
    const requestHash = createHash("sha256").update(`${target}\n`).update(body).digest("hex");

    try {
        const { id } = await db.idempotencyKey.create({ data: { scope, key, requestHash }, select: { id: true } });
        return { id };
    } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }

    const existing = await db.idempotencyKey.findUniqueOrThrow({ where: { scope_key: { scope, key } } });
    if (existing.requestHash !== requestHash) {
        throw new ApiError(422, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used with a different request");
    }
    if (existing.status === null) {
        throw ApiError.conflict("A request with this Idempotency-Key is still being processed", "IDEMPOTENCY_IN_PROGRESS");
    }
    const stored = existing.body as StoredResponse;
    return {
        replay: new NextResponse(stored.bodyBase64 === null ? null : Buffer.from(stored.bodyBase64, "base64"), {
            status: existing.status,
            headers: { ...stored.headers, "Idempotent-Replayed": "true" },
        }),
    };
}

/** Stores the final response (or releases the key after a server error, so the client can retry). */
export async function completeIdempotencyKey(id: string, response: Response) {
    if (response.status >= 500) {
        await db.idempotencyKey.delete({ where: { id } });
        return;
    }
    const headers = Object.fromEntries(
        REPLAY_HEADERS.flatMap((name) => {
            const value = response.headers.get(name);
            return value === null ? [] : [[name, value]];
        }),
    );
    const bodyBase64 = response.body === null ? null : Buffer.from(await response.clone().arrayBuffer()).toString("base64");
    const body: StoredResponse = { bodyBase64, headers };
    await db.idempotencyKey.update({ where: { id }, data: { status: response.status, body } });
}

/** Maintenance: removes expired keys. */
export async function deleteExpiredIdempotencyKeys() {
    const { count } = await db.idempotencyKey.deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - IDEMPOTENCY_TTL_HOURS * 60 * 60 * 1000) } },
    });
    return count;
}
