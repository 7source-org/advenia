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

// Stored in Postgres so the limit holds across all replicas of the application.
// Auth routes use Better Auth's built-in rate limit (src/lib/auth).
const limiters = new Map<string, RateLimiterPrisma>();

function getLimiter({ points, duration }: RateLimitOptions) {
    const id = `${points}:${duration}`;
    let limiter = limiters.get(id);
    if (!limiter) {
        limiter = new RateLimiterPrisma({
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

/** Consumes 1 point for the key (IP or user). Throws ApiError 429 when the limit is exceeded. */
export async function consumeRateLimit(key: string, options: RateLimitOptions = DEFAULT_RATE_LIMIT) {
    if (!env.RATE_LIMIT_ENABLED) return;
    try {
        await getLimiter(options).consume(key);
    } catch (error) {
        if (error instanceof RateLimiterRes) {
            throw ApiError.tooManyRequests(Math.ceil(error.msBeforeNext / 1000));
        }
        throw error;
    }
}

export function getClientIp(request: Request) {
    return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}
