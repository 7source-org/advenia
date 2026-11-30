import type { Prisma } from "@prisma/client";
import { consentSchema, type Consent } from "./schemas";

/** Shared projection for Person responses; secrets stay inside the service. */
export const consentSelect = {
    consentState: true,
    consentDate: true,
    consentVersion: true,
    consentLanguage: true,
    consentGivenBy: true,
    consentChannel: true,
    consentSentAt: true,
    consentExpiresAt: true,
} satisfies Prisma.LinkSelect;
type ConsentRow = Prisma.LinkGetPayload<{ select: typeof consentSelect }>;
export function consentOf(row: ConsentRow): Consent {
    return consentSchema.parse({
        state: row.consentState === "pending" && consentRequestExpired(row.consentExpiresAt) ? "expired" : row.consentState,
        sentAt: row.consentSentAt,
        expiresAt: row.consentExpiresAt,
        date: row.consentDate,
        version: row.consentVersion,
        language: row.consentLanguage,
        givenBy: row.consentGivenBy,
        channel: row.consentChannel,
    });
}

/** All request readers and writers share the same thirty-day lifetime. */
export const consentRequestExpiresAt = (sentAt: Date) => new Date(sentAt.getTime() + 30 * 86400000);
export const consentRequestExpired = (expiresAt: Date | null) => expiresAt !== null && expiresAt.getTime() <= Date.now();
