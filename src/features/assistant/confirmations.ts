import { requestChurchExportSchema } from "@/features/church-transfer/schemas";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { Actor } from "@/lib/auth";
import { ApiError } from "@/lib/api/errors";
import { toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { blockSchema, type Block, type ConfirmationApproval, type ConfirmationsQuery } from "./schemas";
import { isOperation, stricter, type ApprovalMode, type OperationName } from "./operations";
import { chatSetting, toolContext, type Setting } from "./setting";
import {
    captureReceipt,
    type ToolReceipt,
    validation,
    operationOf,
    type Outcome,
    type Prepared,
    type Secrets,
    type Tool,
    type ToolContext,
} from "./toolkit";
import { toolNamed } from "./tools";

// Confirmations: an action the assistant proposed, waiting for its Person's approval. Each is an immutable proposal
// with a deadline. It is checked again whenever it is read or approved: past its deadline (the Church's current expiry,
// counted from its creation, never later than the deadline it had) it expires; a Church policy now disabling it
// cancels it; a stricter one, or a change to its target, invalidates it and a refreshed proposal replaces it. Approval
// runs the action at most once, however many channels approve it at the same moment.

const select = {
    id: true,
    linkId: true,
    conversationId: true,
    operation: true,
    input: true,
    channel: true,
    mode: true,
    status: true,
    summary: true,
    fingerprint: true,
    reason: true,
    replacedById: true,
    outcome: true,
    expiresAt: true,
    createdAt: true,
    updatedAt: true,
} as const;
type Row = Prisma.AssistantConfirmationGetPayload<{ select: typeof select }>;
type Summary = { title: string; lines: string[] };
type Result = {
    receipt?: ToolReceipt;
    ok: boolean;
    text: string;
    code?: string;
    blocks: Block[];
};

/** How long a stalled approval waits for the one already running before answering with what is stored. */
const settleWait = 20_000;
const minute = 60_000;

const fingerprintOf = (prepared: Prepared) =>
    createHash("sha256")
        .update(JSON.stringify({ state: prepared.state ?? null, version: prepared.version?.toISOString() ?? null }))
        .digest("hex");
const summaryOf = (prepared: Prepared): Summary => ({ title: prepared.title, lines: prepared.lines ?? [] });

export function toConfirmation(row: Row) {
    const summary = row.summary as Summary;
    const outcome = row.outcome as Result | null;
    const tool = toolNamed(row.operation);
    return {
        id: row.id,
        conversationId: row.conversationId,
        operation: row.operation as OperationName,
        mode: row.mode as ApprovalMode,
        status: row.status,
        title: summary.title,
        lines: summary.lines,
        secrets: [...(row.mode === "authenticated" ? (tool?.secrets ?? []) : [])],
        reason: row.reason as "stale" | "policy" | "disabled" | "permission" | null,
        replacedById: row.replacedById,
        outcome: outcome && {
            ok: outcome.ok,
            text: outcome.text,
            ...(outcome.code ? { code: outcome.code } : {}),
            blocks: blockSchema.array().catch([]).parse(outcome.blocks),
        },
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}
export type Confirmation = ReturnType<typeof toConfirmation>;

const notFound = () => ApiError.notFound("Confirmation not found", "AI_CONFIRMATION_NOT_FOUND");
async function find(linkId: string, id: string) {
    const row = await db.assistantConfirmation.findFirst({ where: { id, linkId }, select });
    if (!row) throw notFound();
    return row;
}

function proposal(prepared: Prepared, minutes: number) {
    return { summary: summaryOf(prepared), fingerprint: fingerprintOf(prepared), expiresAt: new Date(Date.now() + minutes * minute) };
}

/** Proposes an action for the Person's approval: what it will do and its target's state now, with a deadline. */
export async function proposeConfirmation(
    context: ToolContext,
    where: { linkId: string; conversationId: string | null; minutes: number },
    tool: Tool,
    input: unknown,
    mode: ApprovalMode,
): Promise<Outcome> {
    const prepared = await tool.prepare!(context, input as never);
    const row = await db.assistantConfirmation.create({
        data: {
            linkId: where.linkId,
            channel: context.actor.via === "whatsapp" ? "whatsapp" : "web",
            conversationId: where.conversationId,
            operation: tool.name,
            input: input as Prisma.InputJsonValue,
            mode,
            ...proposal(prepared, where.minutes),
        },
        select,
    });
    await auditConfirmation(context.actor, context.church.church.id, row, "proposed");
    return {
        output: {
            confirmation: row.id,
            status: "awaiting the person's approval",
            approvedIn: mode === "conversation" ? "the conversation (its confirmation card)" : "Advenia, in a secure form",
            summary: prepared.title,
            note: "Nothing has changed yet. Say what it will do and that it runs only once they approve it; never ask for passwords or codes.",
        },
        blocks: [{ type: "confirmation", id: row.id, title: prepared.title }],
    };
}

type Checked = {
    row: Row;
    prepared?: Prepared;
    tool?: Tool;
    forbidden?: boolean;
};

/**
 * Ends the window of the invalidated confirmations a settled one replaced: their notice ("review the refreshed
 * summary") would point to a request no longer awaiting approval.
 */
const retire = (id: string, tx: Prisma.TransactionClient = db) =>
    tx.assistantConfirmation.updateMany({ where: { replacedById: id, status: "invalidated" }, data: { expiresAt: new Date() } });

/** Closes a still-open confirmation (expired, cancelled, rejected): another caller may have settled it first. */
async function close(
    actor: Actor,
    churchId: string,
    row: Row,
    status: "expired" | "cancelled" | "rejected",
    reason: string | null = null,
    expected?: Date,
): Promise<Row> {
    await db.$transaction(async (tx) => {
        const changed = await tx.assistantConfirmation.updateMany({
            where: { id: row.id, status: row.status, updatedAt: expected },
            data: { status, reason },
        });
        if (!changed.count) {
            if (expected) throw ApiError.preconditionFailed();
            return;
        }
        await retire(row.id, tx);
        await auditConfirmation(actor, churchId, { ...row, status }, status, tx);
    });
    return find(row.linkId, row.id);
}

/** Invalidates a confirmation and proposes the refreshed one in its place, in the mode the Church asks now. */
async function replace(
    context: ToolContext,
    row: Row,
    from: "pending" | "executing",
    reason: "stale" | "policy",
    mode: string,
    prepared: Prepared,
    minutes: number,
) {
    return db
        .$transaction(async (tx) => {
            const fresh = await tx.assistantConfirmation.create({
                data: {
                    linkId: row.linkId,
                    conversationId: row.conversationId,
                    channel: row.channel,
                    operation: row.operation,
                    input: row.input as Prisma.InputJsonValue,
                    mode,
                    ...proposal(prepared, minutes),
                },
                select,
            });
            const changed = await tx.assistantConfirmation.updateMany({
                where: { id: row.id, status: from },
                data: { status: "invalidated", reason, replacedById: fresh.id },
            });
            // Another check settled it first: its replacement stands, this one is not kept.
            if (!changed.count) throw new Settled();
            await retire(row.id, tx);
            const invalidated = await tx.assistantConfirmation.findUniqueOrThrow({ where: { id: row.id }, select });
            await auditConfirmation(context.actor, context.church.church.id, invalidated, "invalidated", tx);
            await auditConfirmation(context.actor, context.church.church.id, fresh, "proposed", tx);
            return invalidated;
        })
        .catch(async (error: unknown) => (error instanceof Settled ? find(row.linkId, row.id) : Promise.reject(error)));
}
class Settled extends Error {}

/**
 * Checks a pending confirmation against now: its deadline under the Church's current expiry, the Church's current
 * policy, the Person's current permissions and its target's current state.
 */
async function check(row: Row, context: ToolContext, setting: Setting, reads?: Map<string, Promise<Prepared>>): Promise<Checked> {
    if (row.status !== "pending") return { row };
    // The earlier of its deadline and the current expiry counted from its creation: never extended, never revived.
    const deadline = new Date(Math.min(+row.expiresAt, +row.createdAt + setting.identity.confirmationMinutes * minute));
    if (+deadline < +row.expiresAt) {
        await db.assistantConfirmation.updateMany({ where: { id: row.id, status: "pending" }, data: { expiresAt: deadline } });
        row = { ...row, expiresAt: deadline };
    }
    if (Date.now() >= +deadline) return { row: await close(context.actor, setting.access.churchId, row, "expired") };
    const tool = isOperation(row.operation) ? toolNamed(row.operation) : undefined;
    if (!tool) return { row: await close(context.actor, setting.access.churchId, row, "cancelled", "disabled") };
    const mode = context.mode(operationOf(tool));
    if (mode === "disabled") return { row: await close(context.actor, setting.access.churchId, row, "cancelled", "disabled") };
    // Confirmation never grants a permission: the Person must still be allowed the action itself.
    if (!tool.available(context)) return { row, tool, forbidden: true };
    let prepared: Prepared;
    try {
        const key = JSON.stringify([row.operation, row.input]);
        const target = reads?.get(key) ?? tool.prepare!(context, row.input as never);
        reads?.set(key, target);
        prepared = await target;
    } catch (error) {
        // A target the Person can no longer reach (deleted, or out of their sight) is not theirs to approve.
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return { row, tool, forbidden: true };
        throw error;
    }
    // A stricter policy asks for a new request in the channel it requires; a relaxed one keeps this one as it is.
    if (mode !== "auto" && stricter(mode, row.mode as ApprovalMode))
        return { row: await replace(context, row, "pending", "policy", mode, prepared, setting.identity.confirmationMinutes) };
    if (fingerprintOf(prepared) !== row.fingerprint)
        return { row: await replace(context, row, "pending", "stale", row.mode, prepared, setting.identity.confirmationMinutes) };
    return { row, prepared, tool };
}

/** The error a confirmation no longer awaiting approval answers with. */
async function closed(row: Row): Promise<never> {
    if (row.status === "invalidated") {
        const replacement = row.replacedById ? await db.assistantConfirmation.findFirst({ where: { id: row.replacedById }, select }) : null;
        throw ApiError.conflict(
            row.reason === "policy"
                ? "The Church now confirms this action differently: review the new request"
                : "What this confirmation would change has changed: review the refreshed summary",
            "AI_CONFIRMATION_INVALIDATED",
            { replacedById: row.replacedById, confirmation: replacement && toConfirmation(replacement) },
        );
    }
    if (row.status === "expired") throw ApiError.conflict("This confirmation expired", "AI_CONFIRMATION_EXPIRED");
    if (row.status === "rejected") throw ApiError.conflict("This confirmation was rejected", "AI_CONFIRMATION_REJECTED");
    throw ApiError.conflict("The Church no longer lets the assistant do this", "AI_CONFIRMATION_CANCELLED");
}

/** Waits for an approval already running elsewhere, then reads what it left. */
async function settled(row: Row) {
    const until = Date.now() + settleWait;
    while (row.status === "executing" && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        row = await find(row.linkId, row.id);
    }
    return row;
}

/** The pending and invalidated confirmations of a Link (each checked again first), or all of them. */
export async function listConfirmations(actor: Actor, linkId: string, query: ConfirmationsQuery) {
    const where: Prisma.AssistantConfirmationWhereInput =
        query.status === "open"
            ? {
                  linkId,
                  OR: [{ status: "pending" }, { status: "invalidated", expiresAt: { gt: new Date() } }],
              }
            : { linkId };
    const data = await checkedPage(actor, linkId, where, toPrismaPage(query));
    const total = await db.assistantConfirmation.count({ where });
    return {
        data,
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

export async function confirmationsById(actor: Actor, linkId: string, ids: string[]) {
    const rows = ids.length ? await checkedPage(actor, linkId, { linkId, id: { in: ids } }, {}) : [];
    return new Map(rows.map((row) => [row.id, row]));
}

async function checkedPage(
    actor: Actor,
    linkId: string,
    where: Prisma.AssistantConfirmationWhereInput,
    bounds: { take?: number; skip?: number },
) {
    const setting = await chatSetting(actor, linkId);
    const context = await toolContext(actor, setting, "");
    const page = () =>
        db.assistantConfirmation.findMany({
            where,
            select,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...bounds,
        });
    let rows = await page();
    const pending = rows.filter((row) => row.status === "pending");
    // Only revalidate this page. Bound parallel reads and reuse a preparation for identical targets in the poll.
    const reads = new Map<string, Promise<Prepared>>();
    for (let i = 0; i < pending.length; i += 4) {
        await Promise.all(pending.slice(i, i + 4).map((row) => check(row, context, setting, reads)));
    }
    if (pending.length) rows = await page();
    return rows.map(toConfirmation);
}

/** One confirmation, checked again: a changed target shows its refreshed replacement. */
export async function getConfirmation(actor: Actor, linkId: string, id: string) {
    const setting = await chatSetting(actor, linkId);
    const { row } = await check(await find(linkId, id), await toolContext(actor, setting, ""), setting);
    return toConfirmation(row);
}

export async function rejectConfirmation(actor: Actor, linkId: string, id: string, expected?: Date) {
    const setting = await chatSetting(actor, linkId);
    const row = await find(linkId, id);
    if (expected && +expected !== +row.updatedAt) throw ApiError.preconditionFailed();
    if (!["pending", "invalidated", "rejected"].includes(row.status)) await closed(row);
    const rejected = row.status === "rejected" ? row : await close(actor, setting.access.churchId, row, "rejected", null, expected);
    if (rejected.status !== "rejected") await closed(rejected);
    return toConfirmation(rejected);
}

function auditConfirmation(actor: Actor, churchId: string, row: Row, action: string, tx?: Prisma.TransactionClient) {
    return audit(
        {
            action: `assistant.confirmation-${action}`,
            userId: actor.userId,
            entity: "assistantConfirmation",
            entityId: row.id,
            churchId,
            metadata: { operation: row.operation, mode: row.mode, status: row.status },
        },
        tx,
    );
}

/**
 * Approves a confirmation and runs its action, once: through the conversation (`conversation`), or in Advenia's
 * secure form with a signed-in session (`authenticated`, which also brings the secrets an action needs). Approving
 * again, or from another channel at the same time, answers with the same outcome.
 */
export async function approveConfirmation(
    actor: Actor,
    linkId: string,
    id: string,
    input: ConfirmationApproval,
    { channel, expected }: { channel: ApprovalMode; expected?: Date },
) {
    const setting = await chatSetting(actor, linkId);
    let row = await find(linkId, id);
    if (expected && +expected !== +row.updatedAt) throw ApiError.preconditionFailed();
    row = await settled(row);
    if (row.status === "executing" || row.status === "executed" || row.status === "failed") return toConfirmation(row);
    if (row.status !== "pending") return closed(row);
    const context = await toolContext(actor, setting, "");
    const checked = await check(row, context, setting);
    if (checked.row.status !== "pending") {
        const latest = await settled(checked.row);
        if (["executing", "executed", "failed"].includes(latest.status)) return toConfirmation(latest);
        return closed(latest);
    }
    if (checked.forbidden) throw ApiError.forbidden("You may no longer do this", "AI_CONFIRMATION_FORBIDDEN");
    const { tool, prepared } = checked as Required<Checked>;
    // A session rule is never lifted: an authenticated confirmation is approved only in Advenia, signed in.
    if (row.mode === "authenticated" && (channel !== "authenticated" || actor.via !== "session"))
        throw ApiError.forbidden("Confirm this in Advenia, signed in", "AI_CONFIRMATION_AUTHENTICATED");
    const secrets: Secrets = {};
    for (const name of tool.secrets ?? []) {
        const value = input.secrets?.[name];
        if (channel !== "authenticated" || !value)
            throw ApiError.badRequest("This confirmation needs its secure form", "AI_CONFIRMATION_SECRET");
        secrets[name] = value;
    }
    if (tool.name === "export_church") {
        if (!input.acknowledged) throw ApiError.badRequest("Read what is and is not exported", "CHURCH_EXPORT_NOT_ACKNOWLEDGED");
        if (!requestChurchExportSchema(validation).safeParse({ acknowledged: input.acknowledged, password: secrets.password }).success)
            throw ApiError.badRequest("Invalid export password length", "AI_CONFIRMATION_SECRET");
    }
    // Exactly one approval claims it; any other waits for its outcome.
    const claimed = await db.assistantConfirmation.updateMany({
        where: { id, status: "pending", updatedAt: expected, expiresAt: { gt: new Date() } },
        data: { status: "executing" },
    });
    if (!claimed.count) {
        row = await settled(await find(linkId, id));
        if (row.status === "pending" && +row.expiresAt <= Date.now())
            return closed(await close(actor, setting.access.churchId, row, "expired"));
        if (expected && !["executing", "executed", "failed"].includes(row.status)) throw ApiError.preconditionFailed();
        return row.status === "executing" || row.status === "executed" || row.status === "failed" ? toConfirmation(row) : closed(row);
    }
    let result: Result;
    try {
        const receipt = captureReceipt(context);
        const outcome = await tool.run(context, row.input as never, {
            version: prepared.version,
            secrets,
            prepared,
            acknowledged: input.acknowledged,
        });
        result = {
            ...(receipt.sent || receipt.drafts.length ? { receipt } : {}),
            ok: true,
            text: context.t("outcome.done", { title: prepared.title }),
            blocks: outcome.blocks ?? [],
        };
    } catch (error) {
        if (!(error instanceof ApiError)) {
            await db.assistantConfirmation.updateMany({ where: { id, status: "executing" }, data: { status: "pending" } });
            throw error;
        }
        // Its target changed between the check and the change: the service refused it, so it is refreshed instead.
        if (error.status === 412 || error.code === "SCHEDULE_PREVIEW_STALE") {
            const fresh = await tool.prepare!(context, row.input as never);
            return closed(await replace(context, row, "executing", "stale", row.mode, fresh, setting.identity.confirmationMinutes));
        }
        result = { ok: false, text: context.t("outcome.failed", { title: prepared.title }), code: error.code, blocks: [] };
    }
    row = await db.$transaction(async (tx) => {
        const saved = await tx.assistantConfirmation.update({
            where: { id },
            data: { status: result.ok ? "executed" : "failed", outcome: result as Prisma.InputJsonValue },
            select,
        });
        await retire(id, tx);
        // The conversation it came from tells what happened, wherever it was approved.
        if (saved.conversationId)
            await tx.assistantMessage.create({
                data: {
                    conversationId: saved.conversationId,
                    role: "assistant",
                    content: result.text,
                    ...(result.blocks.length ? { blocks: result.blocks } : {}),
                },
            });
        return saved;
    });
    await auditConfirmation(actor, setting.access.churchId, row, "approved");
    return toConfirmation(row);
}
