import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { consumeQuota } from "@/lib/rate-limit";
import { readAI } from "./config";
import { ceilings, churchAssistantChange, type Safeguards } from "./schemas";
import { normalize } from "./screening";

// Per-Link safeguards of every assistant request, on every channel: operational anti-flooding limits (never counted as
// abuse) and the temporary block that repeated unrelated requests earn.

/** A Link's safeguards: the Church's own values, its operational limits and caps never above the Instance's. */
export function effectiveSafeguards(instance: Safeguards, church: Partial<Safeguards>): Safeguards {
    const result = { ...instance, ...church };
    for (const key of ceilings) result[key] = Math.min(instance[key], church[key] ?? instance[key]);
    return result;
}

/** The safeguards in force for a Link now. */
export async function linkSafeguards(linkId: string) {
    const [{ config }, link] = await Promise.all([
        readAI(),
        db.link.findUniqueOrThrow({ where: { id: linkId }, select: { church: { select: { assistant: true } } } }),
    ]);
    return effectiveSafeguards(config.safeguards, churchAssistantChange.parse(link.church.assistant ?? {}).safeguards ?? {});
}

/** Refuses a Church limit or cap above the Instance's ceiling. */
export function checkChurchSafeguards(instance: Safeguards, church: Partial<Safeguards>) {
    const above = ceilings.filter((key) => (church[key] ?? 0) > instance[key]);
    if (above.length)
        throw ApiError.badRequest("A Church limit is above the Instance ceiling", "AI_SAFEGUARD_ABOVE_CEILING", { fields: above });
}

const blocked = (until: Date) =>
    new ApiError(403, "AI_BLOCKED", "The assistant is paused for this Link after repeated unrelated requests", {
        until: until.toISOString(),
    });

/**
 * Admits one AI request of a Link, before any transcription or model call: its operational limit per minute
 * (`429 AI_RATE_LIMITED`), then an active block (`403 AI_BLOCKED`, with its release time). Neither counts as abuse,
 * and a request refused during a block never moves its release time.
 */
export async function admit(linkId: string, safeguards: Safeguards, kind: "message" | "transcription") {
    const points = kind === "message" ? safeguards.messagesPerMinute : safeguards.transcriptionsPerMinute;
    const wait = await consumeQuota(`assistant-${kind}:${linkId}`, { points, duration: 60 });
    if (wait !== null)
        throw new ApiError(
            429,
            "AI_RATE_LIMITED",
            "Too many assistant requests, wait a moment",
            { retryAfter: wait },
            {
                "Retry-After": String(wait),
            },
        );
    const until = await blockedUntil(linkId);
    if (until) throw blocked(until);
}

/** A block's release time while it still holds, else null. */
export const activeBlock = (until: Date | null | undefined) => (until && until > new Date() ? until : null);

/** When the Link's block ends, while it lasts. */
export async function blockedUntil(linkId: string, tx: Prisma.TransactionClient = db) {
    const link = await tx.link.findUnique({ where: { id: linkId }, select: { assistantBlockedUntil: true } });
    return activeBlock(link?.assistantBlockedUntil);
}

/** One key per request text, so the same message delivered twice (a resend, a double click) counts once. */
const strikeKey = (content: string) => createHash("sha256").update(normalize(content).trim()).digest("hex");

/**
 * Counts a submitted message that held a clearly unrelated request, once per distinct message within the window. One
 * occurrence before the threshold earns a private warning; the threshold starts the block from now (audited, with ids
 * only) and clears the count.
 */
export async function countStrike(
    linkId: string,
    content: string,
    safeguards: Safeguards,
    by: { churchId: string; userId: string | null },
) {
    const now = new Date();
    const windowStart = new Date(+now - safeguards.abuseWindowMinutes * 60000);
    return db.$transaction(async (tx) => {
        // One count at a time per Link, so two messages arriving together never both pass the threshold unseen.
        await tx.$queryRaw`SELECT 1 FROM "link" WHERE "id" = ${linkId} FOR UPDATE`;
        // Counts outside the window are spent: the same text sent again later counts anew.
        await tx.assistantStrike.deleteMany({ where: { linkId, createdAt: { lte: windowStart } } });
        const added = await tx.assistantStrike.createMany({
            data: { linkId, messageKey: strikeKey(content), createdAt: now },
            skipDuplicates: true,
        });
        if (!added.count) return { warning: false, blockedUntil: null };
        const count = await tx.assistantStrike.count({ where: { linkId } });
        if (count < safeguards.abuseThreshold) return { warning: count === safeguards.abuseThreshold - 1, blockedUntil: null };
        const until = new Date(+now + safeguards.abuseBlockMinutes * 60000);
        await tx.link.update({ where: { id: linkId }, data: { assistantBlockedUntil: until } });
        await tx.assistantStrike.deleteMany({ where: { linkId } });
        await audit(
            {
                action: "link.assistant-blocked",
                churchId: by.churchId,
                userId: by.userId,
                entity: "link",
                entityId: linkId,
                metadata: { minutes: safeguards.abuseBlockMinutes, until: until.toISOString() },
            },
            tx,
        );
        return { warning: false, blockedUntil: until };
    });
}

/** Takes back the count of a message that was not kept after all. */
export async function undoStrike(linkId: string, content: string, tx: Prisma.TransactionClient) {
    await tx.assistantStrike.deleteMany({ where: { linkId, messageKey: strikeKey(content) } });
}
