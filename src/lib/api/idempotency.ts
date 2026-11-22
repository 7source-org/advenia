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

type Claim = { id: string } | { replay: NextResponse };

/**
 * Registers the key before running the handler. Returns `replay` when the same request was already answered.
 * Returns null when the request doesn't use idempotency (no header, or a read).
 */
export async function claimIdempotencyKey(request: Request, scope: string, route: string): Promise<Claim | null> {
    const key = request.headers.get(IDEMPOTENCY_HEADER);
    if (!key || !MUTATING.has(request.method)) return null;
    if (key.length > 255) throw ApiError.badRequest("Idempotency-Key must have at most 255 characters", "INVALID_IDEMPOTENCY_KEY");

    const body = await request.clone().text();
    const requestHash = createHash("sha256").update(`${request.method} ${route}\n${body}`).digest("hex");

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
    return {
        replay: NextResponse.json(existing.body, { status: existing.status, headers: { "Idempotent-Replayed": "true" } }),
    };
}

/** Stores the final response (or releases the key after a server error, so the client can retry). */
export async function completeIdempotencyKey(id: string, response: Response) {
    if (response.status >= 500) {
        await db.idempotencyKey.delete({ where: { id } });
        return;
    }
    const isJson = response.headers.get("content-type")?.includes("application/json");
    const body = isJson ? ((await response.clone().json()) as Prisma.InputJsonValue) : Prisma.JsonNull;
    await db.idempotencyKey.update({ where: { id }, data: { status: response.status, body } });
}

/** Maintenance: removes expired keys. */
export async function deleteExpiredIdempotencyKeys() {
    const { count } = await db.idempotencyKey.deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - IDEMPOTENCY_TTL_HOURS * 60 * 60 * 1000) } },
    });
    return count;
}
