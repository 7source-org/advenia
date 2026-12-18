import { Prisma } from "@prisma/client";
import { audit, auditMany } from "@/lib/audit";
import { db } from "@/lib/db";
import { readAI } from "./config";
import { activeStatuses } from "./schemas";

// What other features call when a Link changes (docs/architecture/lifecycle-hooks.md), and the daily retention of the
// assistant's memory. Kept free of the assistant's chat and model modules, which import those features in turn.

type Tx = Prisma.TransactionClient;

/**
 * Stops every active task of these Links for a lifecycle change (Link closed, acceptance revoked, Guardian changed):
 * no choice to keep them, and a later reactivation never restarts them. An in-flight step still records its outcome.
 * `erase` also clears what the Person wrote and was told in every task of the Links (acceptance revoked).
 */
export async function cancelLinkTasks(tx: Tx, linkIds: string[], churchId: string, erase = false) {
    if (!linkIds.length) return 0;
    const rows = await tx.assistantTask.updateManyAndReturn({
        where: { linkId: { in: linkIds }, status: { in: [...activeStatuses] } },
        data: { status: "cancelled", plan: {} },
        select: { id: true },
    });
    if (erase)
        await tx.assistantTask.updateMany({
            where: { linkId: { in: linkIds } },
            data: { title: "", request: "", answer: "", correction: null, plan: {} },
        });
    await auditMany(
        rows.map((row) => ({
            action: "assistant.task-cancel",
            entity: "assistantTask",
            entityId: row.id,
            churchId,
            metadata: { cause: "access" },
        })),
        tx,
    );
    return rows.length;
}

/**
 * Daily retention: deletes messages and summaries older than their Church's retention (whether or not the Link is
 * active: deactivation never stops the clock), then the conversations left with neither. Audit entries and the
 * anonymous usage and cost records keep their own retention.
 */
export async function cleanupAssistantMemory(now = new Date()) {
    const { config } = await readAI();
    // Each Church's effective retention, grouped: a few distinct periods, each deleted with one statement per kind.
    // adr-0004: allow-deleted — retention applies to the rows of every Church, deleted or not
    const groups = await db.$queryRaw<{ messages: number; summaries: number; churches: string[] }[]>`
        SELECT LEAST(${config.retention.messages}::int, COALESCE((assistant->'retention'->>'messages')::int, ${config.retention.messages}::int)) AS messages,
               LEAST(${config.retention.summaries}::int, COALESCE((assistant->'retention'->>'summaries')::int, ${config.retention.summaries}::int)) AS summaries,
               array_agg(id) AS churches
        FROM "church" GROUP BY 1, 2`;
    const before = (days: number) => new Date(+now - days * 86_400_000);
    await db.assistantInbound.deleteMany({ where: { createdAt: { lt: before(30) } } });
    await db.assistantThread.deleteMany({ where: { inboundAt: { lt: before(30) } } });
    let removed = 0;
    for (const { messages, summaries, churches } of groups) {
        const link = { churchId: { in: churches } };
        // eslint-disable-next-line advenia/no-query-in-loop -- one statement per distinct retention period, not per row
        const expired = await db.$transaction([
            db.assistantMessage.deleteMany({ where: { createdAt: { lt: before(messages) }, conversation: { link } } }),
            db.assistantSummary.deleteMany({ where: { updatedAt: { lt: before(summaries) }, link } }),
            db.assistantConversation.deleteMany({
                where: { updatedAt: { lt: before(messages) }, link, messages: { none: {} }, summary: { is: null } },
            }),
        ]);
        removed += expired.reduce((sum, { count }) => sum + count, 0);
    }
    return removed;
}

// ── Lifecycle hooks (docs/architecture/lifecycle-hooks.md) ────────────────────────────────────────────────────────

/** Invalidates the open confirmations of these Links: no later change revives them. */
async function invalidateConfirmations(tx: Tx, linkIds: string[], reason: string) {
    const rows = await tx.assistantConfirmation.updateManyAndReturn({
        where: { linkId: { in: linkIds }, status: "pending" },
        data: { status: "invalidated", reason },
        select: { id: true },
    });
    return rows.length;
}

/**
 * A Link deactivated (by an administrator, a refused or revoked Consent, Consent required again) or a minor's
 * Guardian changed: its pending tasks are cancelled and its confirmations invalidated at once, while its history stays
 * (out of reach until the Link is active again) and its retention keeps running. A Guardian change also withdraws the
 * former Guardian's authorization of the assistant.
 */
export async function closeAssistant(tx: Tx, linkIds: string[], churchId: string, { guardianChanged = false } = {}) {
    if (!linkIds.length) return;
    if (guardianChanged)
        await tx.link.updateMany({
            where: { id: { in: linkIds }, assistantAcceptedAt: { not: null } },
            data: { assistantAcceptedAt: null },
        });
    const cancelled = await cancelLinkTasks(tx, linkIds, churchId);
    const invalidated = await invalidateConfirmations(tx, linkIds, "access");
    if (cancelled || invalidated || guardianChanged)
        await auditMany(
            linkIds.map((id) => ({
                action: "assistant.access-closed",
                entity: "link",
                entityId: id,
                churchId,
                metadata: { guardianChanged, tasks: cancelled, confirmations: invalidated },
            })),
            tx,
        );
}

/**
 * Assistant acceptance revoked: the Person's conversations and summaries on the Link are erased (their caller clears
 * the preferences with the acceptance), every
 * pending task is cancelled (with no choice to keep it) and its text erased, and pending confirmations are
 * invalidated. Church Consent and the Person's other Links are untouched.
 */
export async function eraseAssistantMemory(tx: Tx, linkId: string, churchId: string) {
    await clearRoutes(tx, [linkId]);
    await cancelLinkTasks(tx, [linkId], churchId, true);
    await invalidateConfirmations(tx, [linkId], "access");
    await tx.assistantConversation.deleteMany({ where: { linkId } });
    await tx.assistantSummary.deleteMany({ where: { linkId } });
}

/**
 * Removal (every path through `removeLinks`): the Links' conversations, summaries, preferences, tasks and approvals
 * are erased before the Links go. Usage and cost records carry no Person and stay in their Church's totals.
 */
export async function eraseRemovedAssistant(tx: Tx, linkIds: string[]) {
    if (!linkIds.length) return;
    const people = await tx.person.findMany({
        where: {
            links: {
                some: { id: { in: linkIds } },
                none: { id: { notIn: linkIds } },
            },
        },
        select: { id: true },
    });
    const personId = { in: people.map((p) => p.id) };
    await tx.assistantThread.deleteMany({ where: { personId } });
    await tx.assistantInbound.updateMany({
        where: { personId },
        data: { payload: Prisma.DbNull, personId: null },
    });
    await clearRoutes(tx, linkIds);
    await tx.assistantConfirmation.deleteMany({
        where: { linkId: { in: linkIds } },
    });
    await tx.assistantTask.deleteMany({ where: { linkId: { in: linkIds } } });
    await tx.assistantConversation.deleteMany({ where: { linkId: { in: linkIds } } });
    await tx.assistantSummary.deleteMany({ where: { linkId: { in: linkIds } } });
    await tx.assistantStrike.deleteMany({ where: { linkId: { in: linkIds } } });
}

/**
 * A Person's registered phone number changed: their conversations, preferences and tasks stay, and every pending
 * confirmation proposed on WhatsApp is invalidated and proposed again, still under its original deadline, so the new
 * number confirms it afresh and the old one never can.
 */
export async function phoneChanged(tx: Tx, personId: string) {
    await tx.assistantThread.deleteMany({ where: { personId } });
    await tx.assistantInbound.updateMany({ where: { personId }, data: { payload: Prisma.DbNull, personId: null } });
    const rows = await tx.assistantConfirmation.findMany({
        where: { channel: "whatsapp", status: "pending", link: { personId } },
        select: {
            id: true,
            linkId: true,
            conversationId: true,
            operation: true,
            input: true,
            mode: true,
            channel: true,
            summary: true,
            fingerprint: true,
            expiresAt: true,
            createdAt: true,
            link: { select: { churchId: true } },
        },
    });
    for (const { id, link, ...row } of rows) {
        // eslint-disable-next-line advenia/no-query-in-loop -- bounded: one Person's pending WhatsApp confirmations
        const fresh = await tx.assistantConfirmation.create({
            data: { ...row, input: row.input as Prisma.InputJsonValue, summary: row.summary as Prisma.InputJsonValue },
            select: { id: true },
        });
        // eslint-disable-next-line advenia/no-query-in-loop -- bounded: one Person's pending WhatsApp confirmations
        await tx.assistantConfirmation.updateMany({
            where: { id, status: "pending" },
            data: { status: "invalidated", reason: "phone", replacedById: fresh.id },
        });
        // eslint-disable-next-line advenia/no-query-in-loop -- bounded: one Person's pending WhatsApp confirmations
        await audit(
            {
                action: "assistant.confirmation-invalidated",
                entity: "assistantConfirmation",
                entityId: id,
                churchId: link.churchId,
                metadata: { reason: "phone" },
            },
            tx,
        );
    }
}

/**
 * What a Person's privacy export and views show of the assistant in each Church: acceptance, preferences and opt-out
 * of their Link, never a conversation, a summary or a task. Null where they never used it.
 */
export async function assistantForPrivacy(churchIds: readonly string[], personId: string) {
    const rows = await db.link.findMany({
        where: { personId, churchId: { in: [...churchIds] } },
        select: { churchId: true, assistantAcceptedAt: true, assistantPreferences: true, assistantOptOut: true },
    });
    return new Map(
        rows.map((row) => [
            row.churchId,
            row.assistantAcceptedAt || row.assistantPreferences || row.assistantOptOut
                ? { acceptedAt: row.assistantAcceptedAt, preferences: row.assistantPreferences, optOut: row.assistantOptOut }
                : null,
        ]),
    );
}

// Invalidate only the removed selection. A queued turn for a different Link stays with that Link.
async function clearRoutes(tx: Tx, linkIds: string[]) {
    await tx.assistantThread.updateMany({
        where: {
            OR: [{ linkId: { in: linkIds } }, { choices: { hasSome: linkIds } }],
        },
        data: {
            source: null,
            offset: 0,
            expiresAt: null,
            linkId: null,
            choices: [],
        },
    });
    await tx.assistantInbound.updateMany({
        where: {
            OR: linkIds.map((id) => ({ payload: { path: ["route"], equals: id } })),
        },
        data: { payload: Prisma.DbNull, personId: null },
    });
}
