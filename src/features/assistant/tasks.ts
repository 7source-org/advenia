import type { AssistantTask, Prisma, AssistantTaskStatus } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { type PaginationQuery, toPrismaPage } from "@/lib/api/pagination";
import { type Actor, sessionActor } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { chatLink, chatSetting, toolContext, type Setting } from "./setting";
import { activeTask, type Task, type TaskControl } from "./schemas";
import { assertWithinBudget, webScope } from "./usage";
import { type ToolCall, type ChatTurn, classify, streamAI, windowOf, outputOf } from "./gateway";
import { estimateTokens, fitContext } from "./budget";
import { frame } from "./framing";
import { toolsFor, specsOf, runTool } from "./tools";
import { operationOf, type ToolContext } from "./toolkit";
import { proposeConfirmation } from "./confirmations";
import { admit } from "./safeguards";
import { asksForCredentials, screen } from "./screening";
import { discardDraft } from "@/features/schedules/service";

type Tx = Prisma.TransactionClient;
const active: AssistantTaskStatus[] = ["running", "paused", "limit", "review"];
type Plan = { calls: ToolCall[]; exchange: ChatTurn[]; results: { id: string; name: string; output: string }[] };
type Step = Omit<Task["steps"][number], "conflicts"> & {
    approvedEffect?: Task["steps"][number]["effect"];
    drafts?: { id: string; serviceId: string; ministryId: string; version: string; conflict?: boolean; undone?: boolean }[];
};
const json = (value: unknown) => value as Prisma.InputJsonValue;
const queue = (tx: Tx, id: string, revision: number) => enqueue("assistant.step", { id, revision }, transactionJobOptions(tx));
async function lockLink(tx: Tx, linkId: string) {
    await tx.$queryRaw`SELECT 1 FROM "link" WHERE id=${linkId} FOR UPDATE`;
}
export async function startTask(
    actor: Actor,
    setting: Setting,
    conversationId: string,
    request: string,
    plan: Plan = { calls: [], results: [], exchange: [] },
) {
    const {
        access: { id: linkId, churchId },
        safeguards,
    } = setting;
    await assertWithinBudget(churchId);
    return db.$transaction(async (tx) => {
        await lockLink(tx, linkId);
        const conversation = await tx.assistantConversation.findFirstOrThrow({
            where: { id: conversationId, linkId },
            select: { title: true },
        });
        if ((await tx.assistantTask.count({ where: { linkId, status: { in: active } } })) >= safeguards.concurrentTasks)
            throw new ApiError(429, "AI_TASK_LIMIT", "Too many active tasks");
        const { id } = await tx.assistantTask.create({
            data: {
                linkId,
                conversationId,
                title: conversation.title,
                requesterId: actor.userId,
                request,
                plan: json(plan),
                allowance: Math.min(safeguards.taskBatch, safeguards.taskMaximum),
            },
            select: { id: true },
        });
        await queue(tx, id, 0);
        await audit({ action: "assistant.task-started", userId: actor.userId, entity: "assistantTask", entityId: id, churchId }, tx);
        return id;
    });
}
export async function detachTasks(tx: Tx, linkId: string, conversationId: string, keep?: boolean) {
    await lockLink(tx, linkId);
    const where = { linkId, conversationId, status: { in: active } };
    if (keep === undefined && (await tx.assistantTask.count({ where })))
        throw ApiError.conflict("Choose whether to keep these tasks", "AI_TASK_CHOICE");
    if (keep === false) {
        const rows = await tx.assistantTask.updateManyAndReturn({
            where,
            data: { status: "cancelled", plan: {} },
            select: { steps: true },
        });
        await settleProposals(
            tx,
            linkId,
            rows.flatMap((row) => row.steps as Step[]),
            true,
        );
    }
}
const select = {
    id: true,
    conversationId: true,
    title: true,
    request: true,
    status: true,
    count: true,
    allowance: true,
    claimed: true,
    answer: true,
    correction: true,
    updatedAt: true,
    steps: true,
} as const;
function present(row: Prisma.AssistantTaskGetPayload<{ select: typeof select }>): Task {
    const { claimed, steps, updatedAt, ...rest } = row;
    return {
        ...rest,
        busy: claimed,
        updatedAt: updatedAt.toISOString(),
        steps: (steps as Step[]).map(({ label, effect, confirmationId, drafts }) => ({
            label,
            effect,
            confirmationId,
            conflicts: drafts?.filter((d) => d.conflict).length ?? 0,
        })),
    };
}
const missing = () => ApiError.notFound("Task not found", "AI_TASK_NOT_FOUND");
export async function listTasks(actor: Actor, linkId: string, query: PaginationQuery) {
    await chatLink(actor, linkId);
    const where = { linkId, requesterId: actor.userId };
    const [rows, total] = await Promise.all([
        db.assistantTask.findMany({
            where,
            select,
            orderBy: [{ status: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
            ...toPrismaPage(query),
        }),
        db.assistantTask.count({ where }),
    ]);
    return { data: rows.map(present), pagination: { ...query, total } };
}
export async function getTask(actor: Actor, linkId: string, id: string) {
    await chatLink(actor, linkId);
    const row = await db.assistantTask.findFirst({ where: { id, linkId, requesterId: actor.userId }, select });
    if (!row) throw missing();
    return present(row);
}

/** A task waits on at most one approval. Follow replacements made by a stricter policy or an edited target. */
async function settleProposals(tx: Tx, linkId: string, steps: Step[], cancel: boolean) {
    const pending = steps.filter((step) => step.effect === "approval" && step.confirmationId);
    if (!pending.length) return;
    const ids = pending.map((step) => step.confirmationId!);
    const rows = await tx.$queryRaw<{ origin: string; id: string; status: string }[]>`
 WITH RECURSIVE proposals AS (
 SELECT id as origin,id,status,"replacedById" FROM "assistantConfirmation" WHERE "linkId"=${linkId} AND id=ANY(${ids}::text[])
 UNION ALL
 SELECT p.origin,c.id,c.status,c."replacedById" FROM proposals p JOIN "assistantConfirmation" c ON c.id=p."replacedById" WHERE c."linkId"=${linkId}
 )
 SELECT origin,id,status FROM proposals WHERE "replacedById" IS NULL`;
    if (cancel)
        await tx.assistantConfirmation.updateMany({
            where: { linkId, id: { in: rows.map((row) => row.id) }, status: "pending" },
            data: { status: "cancelled" },
        });
    for (const step of pending) {
        const current = rows.find((row) => row.origin === step.confirmationId);
        if (!cancel && current?.status !== "executed") throw invalid();
        step.effect = current?.status === "executed" ? (step.approvedEffect ?? "changed") : "failed";
    }
}

const invalid = () => ApiError.conflict("Task state changed", "AI_TASK_STATE");
async function lockTask(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT 1 FROM "assistantTask" WHERE id=${id} FOR UPDATE`;
    return tx.assistantTask.findUnique({ where: { id } });
}
export async function controlTask(actor: Actor, linkId: string, id: string, input: TaskControl) {
    const setting = await chatSetting(actor, linkId);
    const {
        access: { churchId },
        safeguards,
    } = setting;
    const { action } = input;
    if (action === "undo") return undoDrafts(actor, setting, id);
    if (action === "resume" || action === "correct") {
        if (!(await db.assistantTask.count({ where: { id, linkId, requesterId: actor.userId } }))) throw missing();
        await assertWithinBudget(churchId);
        await admit(linkId, safeguards, "message");
    }
    if (input.action === "correct") {
        const content = input.content;
        if (content.length > safeguards.maxCharacters || asksForCredentials(content))
            throw ApiError.badRequest("Invalid correction", "AI_TASK_CORRECTION");
        const verdict = screen(content, { context: true });
        if (
            verdict.kind !== "related" &&
            !(verdict.kind === "uncertain" && (await classify(content, webScope(churchId, "screening"))) === "related")
        )
            throw ApiError.badRequest("Invalid correction", "AI_TASK_CORRECTION");
    }
    return db.$transaction(async (tx) => {
        const row = await lockTask(tx, id);
        if (!row || row.linkId !== linkId || row.requesterId !== actor.userId) throw missing();
        const data: Prisma.AssistantTaskUpdateInput = {};
        if (!activeTask(row.status)) throw invalid();
        if (action !== "pause") {
            const steps = row.steps as Step[];
            await settleProposals(tx, linkId, steps, action !== "resume");
            data.steps = json(await inventory(tx, steps));
        }
        if (action === "pause" && row.status === "running") data.status = "paused";
        else if (action === "cancel") {
            data.status = "cancelled";
            data.plan = {};
        } else if (action === "correct") {
            data.status = "review";
            data.correction = input.content;
        } else if (action === "resume" && !row.claimed && row.status !== "running") {
            const { taskMaximum, taskBatch } = safeguards;
            data.allowance = Math.min(taskMaximum, row.count >= row.allowance ? row.count + taskBatch : row.allowance);
            data.status = row.count >= taskMaximum ? "hardLimit" : "running";
            if (row.correction) {
                data.request = row.correction;
                data.correction = null;
                data.plan = { calls: [], results: [], exchange: [] };
            }
            data.revision = { increment: 1 };
            if (data.status === "running") await queue(tx, id, row.revision + 1);
        } else throw invalid();
        await audit({ action: "assistant.task-" + action, userId: actor.userId, entity: "assistantTask", entityId: id, churchId }, tx);
        return present(await tx.assistantTask.update({ where: { id }, data, select }));
    });
}

/** One provider turn, with completed exchanges kept in whole pairs, newest first when space runs out. */
async function planNext(row: AssistantTask, plan: Plan, setting: Setting, context: ToolContext) {
    const { access, identity, locale } = setting;
    const system = frame({ identity, locale, churchName: access.churchName, preferences: access.preferences, page: [] });
    const tools = specsOf(toolsFor(context));
    const run = streamAI(
        (model) => {
            const window = windowOf(model),
                output = outputOf(model);
            const reserve = estimateTokens(JSON.stringify(tools));
            const fitted = fitContext({ window, output, reserve, system, history: [], current: row.request });
            if (!fitted) return null;
            const messages: ChatTurn[] = [...fitted.messages, ...plan.exchange];
            while (messages.length > 3 && estimateTokens(JSON.stringify(messages)) + reserve + output + estimateTokens(system) > window)
                messages.splice(1, 2);
            return { system, messages, maxOutputTokens: output, tools };
        },
        webScope(access.churchId, "conversation"),
    );
    let text = "";
    let next = await run.next();
    while (!next.done) {
        text += next.value;
        next = await run.next();
    }
    plan.calls = next.value.calls ?? [];
    if (plan.calls.length) plan.exchange.push({ role: "assistant", content: text, calls: plan.calls });
    return text;
}

type Progress = { status: AssistantTaskStatus; step?: Step; answer?: string };
async function advance(row: AssistantTask, plan: Plan, setting: Setting, context: ToolContext): Promise<Progress> {
    const { taskMaximum } = setting.safeguards;
    if (row.count >= taskMaximum) return { status: "hardLimit" };
    if (row.count >= row.allowance) return { status: "limit" };
    const call = plan.calls[0];
    if (!call) {
        const answer = await planNext(row, plan, setting, context);
        return plan.calls.length ? { status: "running" } : { status: "complete", answer };
    }
    const available = toolsFor(context);
    const tool = available.find((t) => t.name === call.name);
    if (!tool) return { status: "forbidden" };
    const label = context.operationLabel(operationOf(tool));
    const where = { linkId: row.linkId, conversationId: row.conversationId, minutes: setting.identity.confirmationMinutes };
    context.propose = (t, input, mode) => proposeConfirmation(context, where, t, input, mode);
    // Last checkpoint before dispatch. An interruption after this point still records the outcome.
    if (!(await db.assistantTask.count({ where: { id: row.id, status: "running", revision: row.revision } }))) return { status: "paused" };
    const drafts: NonNullable<Step["drafts"]> = [];
    context.createdDraft = (value) => drafts.push(value);
    const ran = await runTool(context, available, call, 8192);
    const proposal = ran.blocks.find((b) => b.type === "confirmation");
    const effect = tool.impact === "read" ? "read" : /publish|notification|invite/.test(call.name) ? "irreversible" : "changed";
    const step: Step = {
        label,
        drafts: ran.ok ? drafts : [],
        effect: !ran.ok ? "failed" : drafts.length ? "reversible" : proposal ? "approval" : effect,
        confirmationId: proposal?.id,
        approvedEffect: proposal ? effect : undefined,
    };
    plan.calls.shift();
    plan.results.push({ id: call.id, name: call.name, output: ran.output });
    if (!plan.calls.length) {
        plan.exchange.push({ role: "tool", results: plan.results });
        plan.results = [];
    }
    const count = row.count + 1;
    return {
        step,
        status: !ran.ok
            ? "failed"
            : count >= taskMaximum
              ? "hardLimit"
              : count >= row.allowance
                ? "limit"
                : proposal
                  ? "paused"
                  : "running",
    };
}

/** The (task, revision) pair is the idempotency key for both charged model calls and business mutations.
 * Claim before dispatch. A crash with an unknown outcome must never replay a call that may already have committed. */
export async function runTaskStep({ id, revision }: { id: string; revision: number }) {
    const [row] = await db.assistantTask.updateManyAndReturn({
        where: { id, revision, status: "running", claimed: false },
        data: { claimed: true },
    });
    if (!row) return;
    const plan = row.plan as unknown as Plan;
    let progress: Progress;
    try {
        const user = await db.user.findUnique({ where: { id: row.requesterId }, select: { id: true, role: true, banned: true } });
        if (!user || user.banned) throw ApiError.forbidden();
        const actor = sessionActor(user);
        const setting = await chatSetting(actor, row.linkId);
        await assertWithinBudget(setting.access.churchId);
        progress = await advance(row, plan, setting, await toolContext(actor, setting, row.request));
    } catch (error) {
        progress = {
            status:
                error instanceof ApiError && error.code === "AI_BUDGET_SUSPENDED"
                    ? "paused"
                    : error instanceof ApiError && [403, 404].includes(error.status)
                      ? "forbidden"
                      : "failed",
        };
    }
    await db.$transaction(async (tx) => {
        const latest = await lockTask(tx, id);
        if (!latest || latest.revision !== revision || !latest.claimed) return;
        const status = latest.status === "running" ? progress.status : latest.status;
        const steps = latest.steps as Step[];
        if (progress.step) steps.push(progress.step);
        if (progress.step?.confirmationId && ["cancelled", "review"].includes(status)) await settleProposals(tx, row.linkId, steps, true);
        if (progress.step?.drafts?.length && ["cancelled", "review"].includes(status)) await inventory(tx, steps);
        await tx.assistantTask.update({
            where: { id },
            data: {
                status,
                claimed: false,
                plan: activeTask(status) ? json(plan) : {},
                revision: revision + 1,
                count: steps.length,
                steps: json(steps),
                answer: progress.answer,
            },
        });
        if (status === "running") await queue(tx, id, revision + 1);
    });
}

/** Only Drafts created here are candidates. Never adopt a newer version as the version to undo. */
async function inventory(tx: Tx, steps: Step[]) {
    const drafts = steps.flatMap((s) => (s.effect === "reversible" ? (s.drafts ?? []) : []));
    if (!drafts.length) return steps;
    const rows = await tx.schedule.findMany({
        where: { id: { in: drafts.map((d) => d.id) }, status: "draft", deletedAt: null },
        select: { id: true, updatedAt: true, service: { select: { updatedAt: true } } },
    });
    const current = new Map(rows.map((r) => [r.id, Math.max(+r.updatedAt, +r.service.updatedAt)]));
    for (const step of steps) {
        if (step.effect !== "reversible" || !step.drafts) continue;
        for (const draft of step.drafts) if (!draft.undone && current.get(draft.id) !== Date.parse(draft.version)) draft.conflict = true;
        if (step.drafts.every((d) => d.conflict || d.undone)) step.effect = "conflict";
    }
    return steps;
}

/** An explicit disposal by the signed-in Person. Each discard is authorized and version checked under the planning lock. */
async function undoDrafts(actor: Actor, setting: Setting, id: string) {
    const linkId = setting.access.id;
    const context = await toolContext(actor, setting, "");
    if (context.mode("discard_draft") === "disabled") throw ApiError.forbidden();
    const [row] = await db.assistantTask.updateManyAndReturn({
        where: {
            id,
            linkId,
            requesterId: actor.userId,
            status: { in: ["cancelled", "review", "complete", "hardLimit", "failed"] },
            claimed: false,
        },
        data: { claimed: true },
    });
    if (!row) throw invalid();
    const steps = row.steps as Step[];
    try {
        await inventory(db, steps);
        for (const s of steps) {
            if (s.effect !== "reversible" || !s.drafts) continue;
            for (const draft of s.drafts) {
                if (draft.conflict || draft.undone) continue;
                const { serviceId, ministryId, version } = draft;
                try {
                    await discardDraft(context.church, { serviceId, ministryId }, new Date(version));
                    draft.undone = true;
                } catch (error) {
                    if (!(error instanceof ApiError) || ![404, 409, 412].includes(error.status)) throw error;
                    draft.conflict = true;
                }
            }
            s.effect = s.drafts.some((d) => d.conflict) ? "conflict" : "undone";
        }
    } finally {
        await db.assistantTask.updateMany({ where: { id }, data: { claimed: false, steps: json(steps) } });
    }
    return getTask(actor, linkId, id);
}

/** A worker can die after committing an external effect but before reporting it. Never retry an uncertain effect. */
export async function recoverStalledTasks() {
    const where = { claimed: true, updatedAt: { lt: new Date(Date.now() - 20 * 60_000) } };
    await db.assistantTask.updateMany({ where: { ...where, status: "running" }, data: { claimed: false, status: "failed" } });
    await db.assistantTask.updateMany({ where: { ...where, status: { not: "running" } }, data: { claimed: false } });
}
