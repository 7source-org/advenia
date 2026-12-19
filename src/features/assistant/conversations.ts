import { knowledgeAnswer, evidenceFor, statesChurchFacts } from "./knowledge-search";
import { captureReceipt, operationOf } from "./toolkit";
import { taskStep, startTask, detachTasks } from "./tasks";
import type { Prisma } from "@prisma/client";
import type { Actor } from "@/lib/auth";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { toPrismaPage, type PaginationQuery } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { proposeConfirmation } from "./confirmations";
import { logger } from "@/lib/logger";
import { considerSummary, memoryOf, modelTurns, readableTurns, restricted as readRestricted } from "./memory";
import { standing, storable, widest, type Standing } from "./standing";
import { chatLink, chatSetting, toolContext, type Setting } from "./setting";
import { messagesFor } from "@/i18n/messages";
import { createFormatter, createTranslator } from "next-intl";
import { resolveChurchContext } from "@/features/churches/service";
import { getMinistry } from "@/features/ministries/service";
import { getService } from "@/features/services/service";
import { estimateTokens, fitContext, type Turn } from "./budget";
import { frame } from "./framing";
import { chatScope } from "./usage";
import { classify, outputOf, streamAI, StreamInterrupted, windowOf, type ChatTurn } from "./gateway";
import { admit, countStrike, undoStrike } from "./safeguards";
import { normalize, asksForCredentials, screen, type Screening } from "./screening";
import { runTool, specsOf, toolsFor, type Tool } from "./tools";
import { inGroup, narrow, type GroupTurn } from "./group-scope";
import type { ApprovalMode } from "./operations";
import {
    blockSchema,
    pageContext,
    type Block,
    type ConversationChange,
    type ConversationCreate,
    type ConversationsQuery,
    type MessageCreate,
    type PageContext,
} from "./schemas";

// Private conversations of a Person with their Church's assistant. Each lives on one Link: the Person who owns it
// (never their Guardian) reaches it while the assistant is available and accepted there.

const conversationSelect = { id: true, title: true, pinnedAt: true, createdAt: true, updatedAt: true } as const;
export const messageSelect = {
    id: true,
    role: true,
    content: true,
    blocks: true,
    status: true,
    rating: true,
    scope: true,
    createdAt: true,
    updatedAt: true,
} as const;
type ConversationRow = Prisma.AssistantConversationGetPayload<{ select: typeof conversationSelect }>;
export type MessageRow = Prisma.AssistantMessageGetPayload<{ select: typeof messageSelect }>;

const toConversation = ({ pinnedAt, ...row }: ConversationRow) => ({ ...row, pinned: pinnedAt !== null });
const storedBlocks = blockSchema.array().catch([]);
/** A message as the Person sees it now: a reply read with access they no longer hold keeps only its place. */
export const toMessage = ({ scope, ...row }: MessageRow, current?: Standing) => {
    const restricted = !!current && readRestricted(scope, current);
    return {
        ...row,
        ...(restricted && { content: "" }),
        blocks: restricted ? [] : storedBlocks.parse(row.blocks ?? []),
        rating: row.rating === 1 || row.rating === -1 ? row.rating : null,
        restricted,
    };
};
const notFound = () => ApiError.notFound("Conversation not found", "AI_CONVERSATION_NOT_FOUND");

/** Records an act on the Person's own chat: ids and field names only, never what they wrote. */
function auditChat(actor: Actor, churchId: string, action: string, entity: string, entityId: string, fields?: string[]) {
    return audit({
        action: `assistant.${action}`,
        userId: actor.userId,
        entity,
        entityId,
        churchId,
        ...(fields ? { metadata: { fields } } : {}),
    });
}

export { chatLink };

/** A conversation of the Link: a private one, unless a group turn names its group's (never reachable otherwise). */
export async function findConversation(linkId: string, id: string, tx: Prisma.TransactionClient = db, groupId: string | null = null) {
    const row = await tx.assistantConversation.findFirst({ where: { id, linkId, groupId }, select: conversationSelect });
    if (!row) throw notFound();
    return row;
}

export async function listConversations(actor: Actor, linkId: string, query: ConversationsQuery) {
    await chatLink(actor, linkId);
    const where: Prisma.AssistantConversationWhereInput = {
        linkId,
        groupId: null,
        ...(query.q ? { title: { contains: query.q, mode: "insensitive" } } : {}),
    };
    const [rows, total] = await Promise.all([
        db.assistantConversation.findMany({
            where,
            select: conversationSelect,
            orderBy: [{ pinnedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }, { id: "desc" }],
            ...toPrismaPage(query),
        }),
        db.assistantConversation.count({ where }),
    ]);
    return { data: rows.map(toConversation), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function createConversation(actor: Actor, linkId: string, input: ConversationCreate) {
    const { churchId } = await chatLink(actor, linkId);
    const row = await db.assistantConversation.create({ data: { linkId, title: input.title ?? "" }, select: conversationSelect });
    await auditChat(actor, churchId, "conversation-created", "assistantConversation", row.id);
    return toConversation(row);
}

export async function getConversation(actor: Actor, linkId: string, id: string) {
    await chatLink(actor, linkId);
    return toConversation(await findConversation(linkId, id));
}

export async function updateConversation(actor: Actor, linkId: string, id: string, input: ConversationChange, expected?: Date) {
    const { churchId } = await chatLink(actor, linkId);
    const current = await findConversation(linkId, id);
    const updatedAt = nextUpdatedAt(current.updatedAt);
    const data: Prisma.AssistantConversationUpdateManyMutationInput = { updatedAt };
    if (input.title !== undefined) data.title = input.title;
    if (input.pinned !== undefined) data.pinnedAt = input.pinned ? (current.pinnedAt ?? new Date()) : null;
    const result = await db.assistantConversation.updateMany({ where: { id, linkId, updatedAt: expected ?? current.updatedAt }, data });
    if (!result.count) throw ApiError.preconditionFailed();
    const fields = (["title", "pinned"] as const).filter((field) => input[field] !== undefined);
    await auditChat(actor, churchId, "conversation-updated", "assistantConversation", id, [...fields]);
    return toConversation(await findConversation(linkId, id));
}

export async function deleteConversation(actor: Actor, linkId: string, id: string, keepTasks?: boolean) {
    const { churchId } = await chatLink(actor, linkId);
    await findConversation(linkId, id);
    // Personal data the Person chose to erase: its messages go with it (cascade).
    await db.$transaction(async (tx) => {
        await detachTasks(tx, linkId, id, actor, churchId, keepTasks);
        await tx.assistantConversation.deleteMany({ where: { id, linkId } });
    });
    await auditChat(actor, churchId, "conversation-deleted", "assistantConversation", id);
}

export async function listMessages(actor: Actor, linkId: string, id: string, query: PaginationQuery) {
    await chatLink(actor, linkId);
    await findConversation(linkId, id);
    const where = { conversationId: id };
    const [rows, total, current] = await Promise.all([
        db.assistantMessage.findMany({
            where,
            select: messageSelect,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...toPrismaPage(query),
        }),
        db.assistantMessage.count({ where }),
        standing(actor, linkId),
    ]);
    return { data: rows.map((row) => toMessage(row, current)), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export type Message = ReturnType<typeof toMessage>;
export type ChatEvent =
    | { type: "start"; request?: Message; reply: Message }
    | { type: "delta"; text: string }
    | { type: "block"; block: Block }
    | { type: "end"; reply: Message };

/** Whether a stream has something to show yet: its first text or rich result, or the end of a reply that had none. */
export const isVisibleEvent = (event: ChatEvent) => event.type !== "start";

/** Replies streaming in this process, so a stop request ends them at once and waits for their text to be saved. */
const running = new Map<string, { controller: AbortController; settled: Promise<void> }>();
const historyLimit = 200;
/** Tool steps one interactive turn may take: past them the turn stops cleanly with what it has. */
export const interactiveStepCap = 10;
/** How long a stop waits for its reply's text to be saved before answering with what is stored. */
const stopWait = 5_000;

/** Screens a request: locally first, then (only when that cannot tell) through the classifier. */
/** Local screening, then the classifier when it cannot tell, reading the Person's previous permitted request. */
async function screenRequest(actor: Actor, content: string, context: boolean, history: Turn[], churchId: string): Promise<Screening> {
    const local = screen(content, { context });
    if (local.kind !== "uncertain") return local;
    const verdict = await classify(
        content,
        chatScope(actor, churchId, "screening"),
        history.findLast((turn) => turn.role === "user")?.content,
    );
    return verdict === "related" ? { kind: "related", current: content } : { kind: verdict ?? "ambiguous" };
}

/** The fixed texts the assistant answers without a model, in the Person's language. */
export async function fixedTexts({ locale, timeZone, identity, access, safeguards }: Setting) {
    const t = createTranslator({ locale, messages: await messagesFor(locale), namespace: "AssistantReplies" });
    const format = createFormatter({ locale, timeZone });
    const values = { church: access.churchName, name: identity.name };
    return {
        refusal: t("refusal", values),
        partRefused: t("partRefused", values),
        clarify: t("clarify", values),
        credentials: t("credentials", values),
        stepCap: t("stepCap", { ...values, steps: interactiveStepCap }),
        queued: t("queued"),
        whichTask: t("whichTask"),
        warning: t("warning", { ...values, minutes: safeguards.abuseBlockMinutes }),
        // Human support stays reachable during a pause: the reply says how.
        blocked: (until: Date) =>
            [
                t("blocked", { ...values, time: format.dateTime(until, { dateStyle: "medium", timeStyle: "short" }) }),
                ...(access.support ? [t("support", { support: access.support })] : []),
            ].join(" "),
    };
}

/** What the screen is about, as the Person may see it: anything they may not see is left out without a trace. */
async function describePage(actor: Actor, churchId: string, page: PageContext | undefined) {
    if (!page?.serviceId && !page?.ministryId) return [];
    const context = await resolveChurchContext(actor, { id: churchId });
    const visible = <T>(read: Promise<T>) => read.catch((error: unknown) => (error instanceof ApiError ? null : Promise.reject(error)));
    const [service, ministry] = await Promise.all([
        page.serviceId ? visible(getService(context, page.serviceId)) : null,
        page.ministryId ? visible(getMinistry(context, page.ministryId)) : null,
    ]);
    return [
        ...(service
            ? [`Service on screen: ${service.name}, ${service.localDate} ${service.startTime}–${service.endTime} (${service.timeZone})`]
            : []),
        ...(ministry ? [`Ministry on screen: ${ministry.name}`] : []),
    ];
}

/**
 * What a model reads of a conversation before a moment: the summary of its older turns, then the answered turns it
 * does not cover, oldest first. A reply read with a standing the Person no longer holds (a former leadership) never
 * goes back to a model, nor does a summary that covers one; the request it answered goes with it. `read` is the
 * widest standing what is returned was read under (null: nothing restricted), which a reply built on it inherits.
 */
async function turnsBefore(
    conversationId: string,
    before: Date,
    current: Standing,
): Promise<{ memory: string | null; history: Turn[]; read: Standing | null }> {
    const memory = await memoryOf(conversationId, current);
    const rows = await db.assistantMessage.findMany({
        where: { conversationId, createdAt: { lt: before, ...(memory && { gt: memory.coveredUntil }) }, ...modelTurns },
        select: { role: true, content: true, modelContent: true, scope: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: historyLimit,
    });
    const { turns, read } = readableTurns(rows.toReversed(), current);
    const sources = [...(memory ? [memory.scope] : []), ...(read ? [read] : [])];
    return {
        memory: memory?.content ?? null,
        history: turns.map(({ role, content, modelContent }) => ({ role, content: modelContent ?? content })),
        read: sources.length ? widest(sources) : null,
    };
}

const titleOf = (content: string) => content.split("\n")[0]!.slice(0, 80).trim();

export async function* sendMessage(
    actor: Actor,
    linkId: string,
    conversationId: string,
    input: MessageCreate,
    signal?: AbortSignal,
    /** A turn in a registered WhatsApp group: its restrictions, and what it learns about who may read the reply */
    group?: GroupTurn,
): AsyncGenerator<ChatEvent> {
    const setting = await chatSetting(actor, linkId);
    const conversation = await findConversation(linkId, conversationId, db, group?.groupId ?? null);
    // Inbound cap, operational limit and an active block, before any model call.
    const max = setting.safeguards.maxCharacters;
    if (input.content.length > max)
        throw ApiError.badRequest("The message is too long. Shorten it or split it.", "AI_MESSAGE_TOO_LONG", { max });
    // Private chat admits the message before a possible media download or command.
    if (actor.via !== "whatsapp") await admit(linkId, setting.safeguards, "message");
    const page = await describePage(actor, setting.access.churchId, input.context);
    const now = new Date();
    const scope = await standing(actor, linkId);
    const { memory, history, read } = await turnsBefore(conversationId, now, scope);
    // A credential never reaches any model, the classifier included: the Person is sent to the secure forms.
    const taskCommand =
        /^(pause|resume|cancel|pausar?|retomar?|cancelar?|continuar?|reanudar?) (the |my |a |la |minha |mi )?(task|tarefa|tarea)[.!?]?$/.test(
            normalize(input.content),
        );
    const screening: Screening | { kind: "credentials" } = taskCommand
        ? { kind: "ambiguous" }
        : asksForCredentials(input.content)
          ? { kind: "credentials" }
          : await screenRequest(actor, input.content, history.length > 0 || page.length > 0, history, setting.access.churchId);
    const answered = screening.kind === "related" || screening.kind === "mixed";
    const modelContent = !answered ? "" : screening.current === input.content ? null : screening.current;
    const [request, reply] = await db.$transaction(async (tx) => {
        // A web turn changes the topic for any prepared WhatsApp continuation too.
        if (actor.via !== "whatsapp")
            await tx.assistantThread.updateMany({ where: { linkId, source: { not: null } }, data: { source: null } });
        const created = await Promise.all([
            tx.assistantMessage.create({
                data: { conversationId, role: "user", content: input.content, modelContent, pageContext: input.context, createdAt: now },
                select: messageSelect,
            }),
            tx.assistantMessage.create({
                data: {
                    conversationId,
                    role: "assistant",
                    content: "",
                    status: "streaming",
                    modelContent: answered ? null : "",
                    createdAt: new Date(+now + 1),
                },
                select: messageSelect,
            }),
        ]);
        await tx.assistantConversation.update({
            where: { id: conversationId },
            data: { title: conversation.title || titleOf(input.content) },
        });
        return created;
    });
    yield { type: "start", request: toMessage(request), reply: toMessage(reply) };
    // Anything but an answer (a refusal, a warning, a block, a question back) is the requester's alone.
    if (group && (taskCommand || !answered || screening.kind !== "related")) group.private = true;
    if (taskCommand) {
        yield* fixedReply(conversationId, reply.id, (await fixedTexts(setting)).whichTask);
        return;
    }
    const notice = await screeningNotice(setting, screening, { actor, linkId, content: input.content });
    if (!answered) {
        yield* fixedReply(conversationId, reply.id, notice);
        return;
    }
    if (input.background && !group) {
        try {
            await startTask(actor, setting, conversationId, screening.current);
        } catch (error) {
            await db.assistantMessage.deleteMany({ where: { id: { in: [request.id, reply.id] } } });
            throw error;
        }
        yield* fixedReply(conversationId, reply.id, [(await fixedTexts(setting)).queued, notice].filter(Boolean).join("\n\n"));
        return;
    }
    yield* answer({
        actor,
        setting,
        page,
        history,
        memory,
        scope,
        read,
        current: screening.current,
        notice,
        conversationId,
        replyId: reply.id,
        signal,
        group,
        // A request no authorized model can take is refused, not kept: it would overflow every later turn too.
        discard: (tx) =>
            Promise.all([
                tx.assistantMessage.deleteMany({ where: { id: { in: [request.id, reply.id] } } }),
                tx.assistantConversation.update({ where: { id: conversationId }, data: { title: conversation.title } }),
                // A request that is not kept is not counted either: sent again, it counts then.
                ...(screening.kind === "mixed" ? [undoStrike(linkId, input.content, tx)] : []),
            ]),
    });
}

/**
 * What the assistant adds to its answer after screening: the refusal of a request (or of its unrelated parts) or a
 * request for clarification, then a private warning or the block the counted request earned.
 */
async function screeningNotice(
    setting: Setting,
    screening: Screening | { kind: "credentials" },
    sent: { actor: Actor; linkId: string; content: string },
) {
    if (screening.kind === "related") return "";
    const texts = await fixedTexts(setting);
    if (screening.kind === "credentials") return texts.credentials;
    if (screening.kind === "ambiguous" || screening.kind === "uncertain") return texts.clarify;
    const strike = await countStrike(sent.linkId, sent.content, setting.safeguards, {
        churchId: setting.access.churchId,
        userId: sent.actor.userId,
    });
    return [
        screening.kind === "mixed" ? texts.partRefused : texts.refusal,
        ...(strike.warning ? [texts.warning] : []),
        ...(strike.blockedUntil ? [texts.blocked(strike.blockedUntil)] : []),
    ].join("\n\n");
}

/** An answer given without any model: a refusal or a request for clarification. */
async function* fixedReply(conversationId: string, replyId: string, content: string): AsyncGenerator<ChatEvent> {
    await db.assistantMessage.update({ where: { id: replyId }, data: { content, status: "complete" } });
    yield { type: "delta", text: content };
    yield { type: "end", reply: toMessage(await findMessage(conversationId, replyId)) };
}

/**
 * A turn answered without any model (a reply to a quoted Notification), kept in the Link's latest conversation so the
 * Person reads it in Advenia and a later turn has it as context. Returns the reply's id.
 */
export async function recordFixedTurn(actor: Actor, linkId: string, request: string, reply: string) {
    const conversation =
        (await db.assistantConversation.findFirst({
            where: { linkId, groupId: null },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
            select: { id: true, title: true },
        })) ?? (await createConversation(actor, linkId, {}));
    const now = new Date();
    const [, saved] = await db.$transaction([
        db.assistantMessage.create({ data: { conversationId: conversation.id, role: "user", content: request, createdAt: now } }),
        db.assistantMessage.create({
            data: { conversationId: conversation.id, role: "assistant", content: reply, createdAt: new Date(+now + 1) },
            select: { id: true },
        }),
        db.assistantConversation.update({ where: { id: conversation.id }, data: { title: conversation.title || titleOf(request) } }),
    ]);
    return saved.id;
}

/** Answers again the request of a reply that was interrupted or stopped, as a new reply after it. */
export async function* retryMessage(
    actor: Actor,
    linkId: string,
    conversationId: string,
    messageId: string,
    signal?: AbortSignal,
): AsyncGenerator<ChatEvent> {
    const setting = await chatSetting(actor, linkId);
    await findConversation(linkId, conversationId);
    await admit(linkId, setting.safeguards, "message");
    const [latest, request] = await Promise.all([
        db.assistantMessage.findFirst({
            where: { conversationId },
            select: { id: true, role: true, status: true, createdAt: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
        db.assistantMessage.findFirst({
            where: { conversationId, role: "user", createdAt: { lt: (await findMessage(conversationId, messageId)).createdAt } },
            select: { content: true, modelContent: true, pageContext: true, createdAt: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
    ]);
    // A request refused whole (no model content) never had a reply to retry.
    if (
        latest?.id !== messageId ||
        latest.role !== "assistant" ||
        !["interrupted", "stopped"].includes(latest.status) ||
        !request ||
        request.modelContent === ""
    ) {
        throw ApiError.conflict("Only the latest interrupted or stopped reply can be retried", "AI_RETRY_UNAVAILABLE");
    }
    const scope = await standing(actor, linkId);
    const { memory, history, read } = await turnsBefore(conversationId, request.createdAt, scope);
    const page = await describePage(actor, setting.access.churchId, pageContext.safeParse(request.pageContext).data);
    const reply = await db.assistantMessage.create({
        data: {
            conversationId,
            role: "assistant",
            content: "",
            status: "streaming",
            createdAt: new Date(Math.max(Date.now(), +latest.createdAt + 1)),
        },
        select: messageSelect,
    });
    yield { type: "start", reply: toMessage(reply) };
    yield* answer({
        actor,
        setting,
        page,
        history,
        memory,
        scope,
        read,
        // Only what screening let through.
        current: request.modelContent ?? request.content,
        conversationId,
        replyId: reply.id,
        signal,
        discard: (tx) => tx.assistantMessage.deleteMany({ where: { id: reply.id } }),
    });
}

async function findMessage(conversationId: string, id: string) {
    const row = await db.assistantMessage.findFirst({ where: { id, conversationId }, select: messageSelect });
    if (!row) throw ApiError.notFound("Message not found", "AI_MESSAGE_NOT_FOUND");
    return row;
}

type Answer = {
    actor: Actor;
    setting: Awaited<ReturnType<typeof chatSetting>>;
    /** What the screen the request came from is about */
    page: string[];
    history: Turn[];
    /** The summary of the conversation's older turns */
    memory: string | null;
    /** The Person's standing as the turn began: recorded on a reply whose tools read anything */
    scope: Standing;
    /** The standing the history and memory given were read under: recorded on any reply built on them */
    read: Standing | null;
    current: string;
    /** What screening adds after the reply (the refusal of a mixed request's unrelated parts, a warning or a block) */
    notice?: string;
    conversationId: string;
    replyId: string;
    /** The request's signal: the Person leaving, which interrupts the reply (their stop goes through stopMessage) */
    signal?: AbortSignal;
    /** Undoes what this turn stored, when no authorized model can take it */
    discard: (tx: Prisma.TransactionClient) => Promise<unknown>;
    group?: GroupTurn;
};

async function* answer({
    actor,
    setting,
    page,
    history,
    memory,
    scope,
    read,
    current,
    notice = "",
    conversationId,
    replyId,
    signal,
    discard,
    group,
}: Answer): AsyncGenerator<ChatEvent> {
    const { access, identity, locale } = setting;
    const controller = new AbortController();
    let settle = () => {};
    const settled = new Promise<void>((resolve) => (settle = resolve));
    running.set(replyId, { controller, settled });
    const stop = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    // A group never reads the Person's private preferences.
    const preferences = group ? null : access.preferences;
    const system = frame({ identity, churchName: access.churchName, locale, preferences, page, memory });
    let content = "";
    const blocks: Block[] = [];
    let steps = 0;
    let actions = 0;
    const prior: ReturnType<typeof taskStep>[] = [];
    let promoted: "queued" | "stepCap" | null = null;
    let failure: unknown = null;
    let finished = false;
    let stopped: boolean | undefined;
    let left: boolean | undefined;
    let flushed = Date.now();
    let suffix: string | undefined;
    try {
        // What a model is offered: every tool the Person may use or, when its window cannot hold them all, the reads.
        const allowed = narrow(toolsFor(await toolContext(actor, setting, current)), group);
        const tiers = [allowed, allowed.filter((tool) => tool.impact === "read")].map((tools) => {
            const specs = specsOf(tools);
            if (identity.knowledge && !group?.operations.length && !group?.ministryIds.length)
                specs.unshift({
                    name: "church_knowledge",
                    description:
                        "Always use this alone to answer questions about local Church facts, customs, documents and policies. The server will answer with citations. Do not answer from general knowledge.",
                    parameters: { type: "object", properties: {}, additionalProperties: false },
                });
            return { tools, specs, tokens: estimateTokens(JSON.stringify(specs)) };
        });
        let offered: Tool[] = [];
        // This turn's tool calls and their results, after the request: they always go in whole.
        const exchange: ChatTurn[] = [];
        let window = 8192;
        let knowledgeOffered = false;
        for (;;) {
            const run = streamAI(
                (model) => {
                    knowledgeOffered = false;
                    window = windowOf(model);
                    const output = outputOf(model);
                    const turn = estimateTokens(JSON.stringify(exchange));
                    for (const tier of tiers) {
                        const fitted = fitContext({ window, output, reserve: tier.tokens + turn, system, history, current });
                        if (!fitted) continue;
                        knowledgeOffered = tier.specs.some((spec) => spec.name === "church_knowledge");
                        offered = tier.tools;
                        return { system, messages: [...fitted.messages, ...exchange], maxOutputTokens: output, tools: tier.specs };
                    }
                    // A window too small for the tools still answers in words, before any tool has run.
                    offered = [];
                    const plain = !exchange.length && fitContext({ window, output, system, history, current });
                    return plain ? { system, messages: plain.messages, maxOutputTokens: output } : null;
                },
                chatScope(actor, access.churchId, "conversation"),
                stop,
            );
            let stepText = "";
            let next = await run.next();
            for (; !next.done; next = await run.next()) {
                stepText += next.value;
                if (knowledgeOffered) continue;
                content += next.value;
                yield { type: "delta", text: next.value };
                if (Date.now() - flushed > 2000) {
                    flushed = Date.now();
                    // Keeps the partial text and notices a stop asked through another server process.
                    // eslint-disable-next-line advenia/no-query-in-loop -- a throttled flush (once per 2 s), not a query per item
                    const saved = await db.assistantMessage.updateMany({ where: { id: replyId, status: "streaming" }, data: { content } });
                    if (!saved.count) controller.abort();
                }
            }
            const calls = next.value.calls ?? [];
            // Church facts come from the Church's sources only: a reply written without consulting them, before any
            // tool ran this turn, is checked and replaced by the sources' answer when it states such facts.
            const consult =
                knowledgeOffered &&
                (calls.some((call) => call.name === "church_knowledge") ||
                    (!calls.length &&
                        !exchange.length &&
                        !!stepText.trim() &&
                        (await statesChurchFacts(current, stepText, chatScope(actor, access.churchId, "conversation")))));
            if (consult) {
                if (group) group.private = true;
                const context = await toolContext(actor, await chatSetting(actor, access.id), current);
                const { rows, conflict } = await evidenceFor(context.church, current);
                await chatLink(actor, access.id);
                const latest = await standing(actor, access.id);
                const permitted = rows.every((row) => latest.permitted?.includes(row.stamp)) ? rows : [];
                if (stop.aborted) break;
                scope.evidence = permitted.map((row) => row.stamp);
                steps++;
                const answer = knowledgeAnswer(permitted, conflict && !!permitted.length, context.t);
                content = answer.content;
                blocks.splice(0, blocks.length, ...answer.blocks);
                yield { type: "delta", text: content };
                for (const block of blocks) yield { type: "block", block };
                break;
            }
            if (knowledgeOffered && stepText) {
                content += stepText;
                yield { type: "delta", text: stepText };
            }
            if (!calls.length) break;
            exchange.push({ role: "assistant", content: stepText, calls });
            const results: { id: string; name: string; output: string }[] = [];
            // Parallel reads can form a single answer. A plan with multiple actions belongs in Tasks.
            actions += calls.filter((call) => offered.some((t) => t.name === call.name && t.impact === "action")).length;
            if (!stop.aborted && actions > 1) {
                await startTask(actor, setting, conversationId, current, { calls, exchange, results }, prior);
                promoted = "queued";
                break;
            }
            for (const call of calls) {
                // A stop or the step cap ends the turn before the next tool, never in the middle of one.
                if (stop.aborted) break;
                if (steps >= interactiveStepCap) {
                    await startTask(
                        actor,
                        setting,
                        conversationId,
                        current,
                        { calls: calls.slice(results.length), exchange, results },
                        prior,
                    );
                    promoted = "stepCap";
                    break;
                }
                steps++;
                // The Church may have changed permissions or policies while the model was answering.
                const latest = await chatSetting(actor, access.id);
                const base = await toolContext(actor, latest, current);
                const where = { linkId: access.id, conversationId, minutes: latest.identity.confirmationMinutes };
                const context = {
                    ...base,
                    propose: (tool: Tool, input: unknown, mode: ApprovalMode) => proposeConfirmation(base, where, tool, input, mode),
                };
                const available = narrow(toolsFor(context), group).filter((tool) => offered.some((t) => t.name === tool.name));
                const receipt = captureReceipt(context);
                const ran = await runTool(context, available, call, window);
                // A tool that refused (or failed) is explained to the requester alone.
                if (group && !ran.ok) group.private = true;
                else if (group)
                    inGroup(
                        group,
                        available.find((tool) => tool.name === call.name)!,
                        context,
                    );
                const action = available.find((tool) => tool.name === call.name && tool.impact === "action");
                if (action && ran.ok) prior.push(taskStep(context.operationLabel(operationOf(action)), ran, receipt));
                results.push({ id: call.id, name: call.name, output: ran.output });
                for (const block of ran.blocks) {
                    blocks.push(block);
                    yield { type: "block", block };
                }
            }
            if (stop.aborted) break;
            if (promoted) break;
            exchange.push({ role: "tool", results });
            if (steps >= interactiveStepCap) {
                await startTask(actor, setting, conversationId, current, { calls: [], exchange, results: [] }, prior);
                promoted = "stepCap";
                break;
            }
        }
        finished = true;
    } catch (error) {
        failure = error;
    } finally {
        stopped = controller.signal.aborted;
        left = !!signal?.aborted;
        const status = stopped ? "stopped" : finished ? "complete" : "interrupted";
        controller.abort();
        const promotedText = promoted ? (await fixedTexts(setting))[promoted] : null;
        if (group && (promoted || notice || status !== "complete")) group.private = true;
        const notices = [...(promotedText ? [promotedText] : []), ...(notice ? [notice] : [])].join("\n\n");
        suffix = notices && (content ? "\n\n" : "") + notices;
        try {
            // A turn whose tools already acted is kept, whatever stopped it: what they did is part of the conversation.
            if (failure instanceof ApiError && failure.code === "AI_REQUEST_TOO_LARGE" && steps === 0) {
                await db.$transaction(discard);
            } else {
                // The notice is part of the answer however the reply ended: a warning or block is never lost.
                content += suffix;
                // A stop asked meanwhile wins over how the stream ended.
                const { status: saved } = await db.assistantMessage.findUniqueOrThrow({ where: { id: replyId }, select: { status: true } });
                await db.assistantMessage.update({
                    where: { id: replyId },
                    data: {
                        content,
                        status: saved === "stopped" ? "stopped" : status,
                        ...(blocks.length ? { blocks } : {}),
                        ...(scope.evidence && { modelContent: "" }),
                        // A reply may repeat what its tools or its context read: it is restricted like them.
                        ...((steps > 0 || read) && { scope: storable(steps > 0 ? scope : read!) }),
                    },
                });
            }
        } finally {
            running.delete(replyId);
            settle();
        }
    }
    // Nobody hears a failure once the Person stopped the reply or left.
    if (failure && !(failure instanceof StreamInterrupted) && !stopped && !left) throw failure;
    if (suffix) yield { type: "delta", text: suffix };
    yield { type: "end", reply: toMessage(await findMessage(conversationId, replyId)) };
    // The reply is already saved: a summary not queued now is asked for again after the next turn. A group turn asks
    // once it is settled whether the turn stays in the group's conversation (`whatsapp-groups.ts`).
    if (!group)
        await considerSummary(conversationId, actor.via).catch((error: unknown) =>
            logger.warn({ err: error, conversationId }, "assistant summary not queued"),
        );
}

/** Stops a reply in progress: its text so far stays, marked as stopped. */
export async function stopMessage(actor: Actor, linkId: string, conversationId: string, messageId: string) {
    await chatLink(actor, linkId);
    await findConversation(linkId, conversationId);
    await findMessage(conversationId, messageId);
    await db.assistantMessage.updateMany({
        where: { id: messageId, conversationId, role: "assistant", status: "streaming" },
        data: { status: "stopped" },
    });
    const reply = running.get(messageId);
    reply?.controller.abort();
    // The reply keeps the text it had: read it once the stream has saved it.
    if (reply) await Promise.race([reply.settled, new Promise((resolve) => setTimeout(resolve, stopWait))]);
    return toMessage(await findMessage(conversationId, messageId));
}

/** The Person's rating of a finished reply (null clears it). */
export async function rateMessage(
    actor: Actor,
    linkId: string,
    conversationId: string,
    messageId: string,
    rating: 1 | -1 | null,
    expected?: Date,
) {
    const { churchId } = await chatLink(actor, linkId);
    await findConversation(linkId, conversationId);
    const message = await findMessage(conversationId, messageId);
    if (message.role !== "assistant" || message.status === "streaming") {
        throw ApiError.conflict("Only a finished reply can be rated", "AI_RATING_UNAVAILABLE");
    }
    const result = await db.assistantMessage.updateMany({
        where: { id: messageId, updatedAt: expected ?? message.updatedAt },
        data: { rating, updatedAt: nextUpdatedAt(message.updatedAt) },
    });
    if (!result.count) throw ApiError.preconditionFailed();
    await auditChat(actor, churchId, "reply-rated", "assistantMessage", messageId, ["rating"]);
    return toMessage(await findMessage(conversationId, messageId));
}
