import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";
import { env } from "@/lib/env";

// Avoids exhausting connections in dev: Next.js reloads modules on every change
// (hot reload), which would recreate the PrismaClient on every request without this cache.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createPrismaClient() {
    const adapter = new PrismaPg({
        connectionString: env.DATABASE_URL,
        max: env.DATABASE_POOL_MAX,
        connectionTimeoutMillis: 10_000,
        ...(env.DATABASE_STATEMENT_TIMEOUT_MS > 0 && { statement_timeout: env.DATABASE_STATEMENT_TIMEOUT_MS }),
    });
    return new PrismaClient({ adapter });
}

export const db = globalForPrisma.prisma ?? createPrismaClient();

if (env.NODE_ENV !== "production") {
    globalForPrisma.prisma = db;
}

/**
 * Deleting domain data is logical (ADR 0004): spread this into the `where` of every read and write of a soft-deletable
 * model (and of the relations filtered on), so a deleted row is "not found" for everyone.
 */
export const notDeleted = { deletedAt: null } as const;

/** A unique index refused the row (checked by the database, so two simultaneous requests can't both win). */
export const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
