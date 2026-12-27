import { RateLimiterPrisma, RateLimiterRes } from "rate-limiter-flexible";
import { ApiError } from "@/lib/api/errors";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

export type RateLimitOptions = {
    /** Requests allowed per window */
    points: number;
    /** Window size in seconds */
    duration: number;
};

export const DEFAULT_RATE_LIMIT: RateLimitOptions = { points: 100, duration: 60 };

/**
 * Each invitation sends an e-mail: one budget per inviter, shared by the Instance's invitations and the Churches'
 * (UI and API alike), so a leaked key can't spam from the Instance's domain.
 */
export const consumeInvitationBudget = (userId: string) => consumeRateLimit(`invite:${userId}`, { points: 30, duration: 60 * 60 });

/**
 * The library's store reads the points and then writes their sum: calls arriving together would fail on a new key, and
 * count as one on a known one. One statement counts each of them.
 */
class AtomicRateLimiter extends RateLimiterPrisma {
    protected async _upsert(key: string, points: number, msDuration: number, forceExpire = false) {
        const now = new Date();
        const expire = msDuration > 0 ? new Date(now.getTime() + msDuration) : null;
        const [row] = await db.$queryRaw<{ points: number; expire: Date | null }[]>`
            INSERT INTO "rateLimiterFlexible" AS current ("key", "points", "expire") VALUES (${key}, ${points}, ${expire}::timestamp)
            ON CONFLICT ("key") DO UPDATE SET
                "points" = CASE WHEN ${forceExpire} OR current."expire" <= ${now}::timestamp
                    THEN excluded."points" ELSE current."points" + excluded."points" END,
                "expire" = CASE WHEN ${forceExpire} OR current."expire" <= ${now}::timestamp
                    THEN excluded."expire" ELSE current."expire" END
            RETURNING "points", "expire"`;
        return row;
    }
}

// Stored in Postgres so the limit holds across all replicas of the application.
// Auth routes use Better Auth's built-in rate limit (src/lib/auth).
const limiters = new Map<string, AtomicRateLimiter>();

function getLimiter({ points, duration }: RateLimitOptions) {
    const id = `${points}:${duration}`;
    let limiter = limiters.get(id);
    if (!limiter) {
        limiter = new AtomicRateLimiter({
            storeClient: db,
            tableName: "rateLimiterFlexible", // model name in the Prisma Client (camelCase)
            keyPrefix: `api:${id}`,
            points,
            duration,
        });
        limiters.set(id, limiter);
    }
    return limiter;
}

/**
 * Consumes 1 point for the key whatever `RATE_LIMIT_ENABLED` says: for a limit the product promises (a Church's
 * per-Link limit), not one that protects the infrastructure. Returns the seconds to wait when over it, else null.
 */
export async function consumeQuota(key: string, options: RateLimitOptions): Promise<number | null> {
    try {
        await getLimiter(options).consume(key);
        return null;
    } catch (error) {
        if (error instanceof RateLimiterRes) return Math.max(1, Math.ceil(error.msBeforeNext / 1000));
        throw error;
    }
}

/** Consumes 1 point for the key (IP or user). Throws ApiError 429 when the limit is exceeded. */
export async function consumeRateLimit(key: string, options: RateLimitOptions = DEFAULT_RATE_LIMIT) {
    if (!env.RATE_LIMIT_ENABLED) return;
    const wait = await consumeQuota(key, options);
    if (wait !== null) throw ApiError.tooManyRequests(wait);
}

export function getClientIp(request: Request) {
    const hops = env.TRUSTED_PROXY_HOPS;
    if (hops > 0) {
        const forwarded = request.headers
            .get("x-forwarded-for")
            ?.split(",")
            .map((part) => part.trim())
            .filter(Boolean);
        if (forwarded && forwarded.length > 0) {
            return forwarded[Math.max(0, forwarded.length - hops)]!;
        }
    }
    return request.headers.get("x-real-ip")?.trim() || "unknown";
}
