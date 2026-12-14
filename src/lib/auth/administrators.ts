import type { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";

/**
 * Makes the changes that can take an Instance administrator away wait for each other until `tx` ends: two of them
 * counting at once would each see the other's administrator still there. Take it before any other lock and before
 * reading the accounts the decision depends on.
 */
export const lockAdministrators = (tx: Prisma.TransactionClient) =>
    tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('instance-administrators'))`;

/** Refuses (`409 LAST_ADMIN`) when no active Instance administrator but `userId` is left. Needs `lockAdministrators`. */
export async function assertOtherAdministrator(tx: Prisma.TransactionClient, userId: string, message: string) {
    const other = await tx.user.findFirst({
        where: { id: { not: userId }, role: "admin", OR: [{ banned: false }, { banned: null }] },
        select: { id: true },
    });
    if (!other) throw ApiError.conflict(message, "LAST_ADMIN");
}
