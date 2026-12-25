import { paginationQuery, sortQuery } from "@/lib/api/pagination";
import type { useTranslations } from "next-intl";
import { evolutionGroupJid } from "@/lib/integrations/evolution/schemas";
import { z } from "zod";
import { confirmationModes, operationNames } from "./operations";
export const purposes = ["conversation", "summary", "complex", "transcription", "embedding"] as const;
export const checks = ["conversation", "tools", "transcription", "embedding", "tokens", "charges"] as const;
export const kinds = ["openai", "google", "anthropic", "compatible", "ollama"] as const;
export type Purpose = (typeof purposes)[number];
export type Check = (typeof checks)[number];
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const tokens = z.int().positive().max(100000000);
export const currencyCode = z.string().regex(/^[A-Z]{3}$/);
export const exchangeRate = z.number().positive().max(1000000);
const money = z.number().nonnegative().max(1000000000);
/**
 * Monthly limits of a Church's assistant: tokens and/or an amount in the reporting currency (null: no limit), the
 * percentages of a limit that alert its administrators, and whether reaching a limit suspends new AI requests.
 */
export const budget = z
    .object({
        tokens: z.int().positive().max(100000000000).nullable(),
        amount: money.positive().nullable(),
        alerts: z.array(z.int().min(1).max(100)).max(5),
        suspend: z.boolean(),
    })
    .meta({ id: "AssistantBudget" });
export type Budget = z.infer<typeof budget>;
/**
 * Usage and cost settings of the Instance: the reporting currency, the exchange rates from the providers' currencies
 * into it, and the monthly limits every Church gets (its caps: a Church may only lower them).
 */
export const usageSettings = z
    .object({
        currency: currencyCode,
        rates: z.record(currencyCode, exchangeRate),
        limits: budget,
    })
    .meta({ id: "AssistantUsageSettings" });
export type UsageSettings = z.infer<typeof usageSettings>;
export const defaultUsage: UsageSettings = {
    currency: "USD",
    rates: {},
    limits: { tokens: null, amount: null, alerts: [], suspend: false },
};
/** A model as it is configured, without its secret */
export const modelSettings = z.object({
    id,
    kind: z.enum(kinds),
    model: z
        .string()
        .regex(/^[\w.:/-]{1,160}$/)
        .refine((name) => !name.includes("..")),
    url: z
        .url({ protocol: /^https?$/ })
        .refine((value) => {
            if (!URL.canParse(value)) return false;
            const url = new URL(value);
            return !url.username && !url.password && !url.search && !url.hash && !value.endsWith("/");
        })
        .optional(),
    context: tokens.optional(),
    output: tokens.optional(),
    dimensions: z.int().min(1).max(4000).optional(),
    /** The currency the provider reports its charges in (ISO 4217); USD when not set */
    currency: currencyCode.optional(),
    /** A local model's cost estimate in the reporting currency, used only when no charge is reported */
    estimate: z.strictObject({ perMillionTokens: money.optional(), perAudioMinute: money.optional() }).optional(),
});
const limits = z.object({ concurrency: z.int().min(1).max(100), seconds: z.int().min(1).max(600) });
/** Transcription providers take at most 25 MB per audio file: no setting goes beyond it. */
export const providerAudioMegabytes = 25;
/**
 * Per-Link safeguards. Operational limits and inbound caps are Instance ceilings a Church may only lower; the abuse
 * threshold, window and block duration are defaults a Church may override for its Links.
 */
export const safeguards = z
    .object({
        messagesPerMinute: z.int().min(1).max(600),
        transcriptionsPerMinute: z.int().min(1).max(120),
        concurrentTasks: z.int().min(1).max(50),
        taskBatch: z.int().min(1).max(500),
        taskMaximum: z.int().min(1).max(1000),
        maxCharacters: z.int().min(100).max(20000),
        maxAudioSeconds: z.int().min(5).max(3600),
        maxAudioMegabytes: z.int().min(1).max(providerAudioMegabytes),
        abuseThreshold: z.int().min(1).max(100),
        abuseWindowMinutes: z.int().min(1).max(1440),
        abuseBlockMinutes: z.int().min(1).max(10080),
    })
    .meta({ id: "AssistantSafeguards" });
export type Safeguards = z.infer<typeof safeguards>;
export const defaultSafeguards: Safeguards = {
    messagesPerMinute: 20,
    transcriptionsPerMinute: 5,
    concurrentTasks: 3,
    taskBatch: 50,
    taskMaximum: 200,
    maxCharacters: 4000,
    maxAudioSeconds: 300,
    maxAudioMegabytes: 10,
    abuseThreshold: 3,
    abuseWindowMinutes: 10,
    abuseBlockMinutes: 15,
};
/** The safeguards a Church may only lower (the rest it may override either way). */
export const ceilings = [
    "messagesPerMinute",
    "transcriptionsPerMinute",
    "concurrentTasks",
    "maxCharacters",
    "maxAudioSeconds",
    "maxAudioMegabytes",
] as const satisfies (keyof Safeguards)[];
/** The inbound caps a client needs to know: longest message, longest and largest voice note. */
export const capKeys = ["maxCharacters", "maxAudioSeconds", "maxAudioMegabytes"] as const satisfies (keyof Safeguards)[];
export type AssistantCaps = Pick<Safeguards, (typeof capKeys)[number]>;
/**
 * How many days the assistant keeps conversation messages and summaries: the Instance's maximums, which a Church may
 * only shorten.
 */
export const retention = z
    .object({ messages: z.int().min(1).max(3650), summaries: z.int().min(1).max(3650) })
    .meta({ id: "AssistantRetention" });
export type Retention = z.infer<typeof retention>;
export const defaultRetention: Retention = { messages: 30, summaries: 90 };
/**
 * What each Church may keep in its knowledge (null: no limit): sources, megabytes of uploaded documents in all and per
 * document, and embedding tokens per month. Enforced on upload and indexing.
 */
export const knowledgeQuota = z
    .object({
        documents: z.int().min(1).max(100000).nullable(),
        totalMegabytes: z.number().positive().max(1000000).nullable(),
        fileMegabytes: z.number().positive().max(10).nullable(),
        embeddingTokens: z.int().positive().max(100000000000).nullable(),
    })
    .meta({ id: "KnowledgeQuota" });
export type KnowledgeQuota = z.infer<typeof knowledgeQuota>;
export const defaultKnowledgeQuota: KnowledgeQuota = { documents: null, totalMegabytes: null, fileMegabytes: null, embeddingTokens: null };
/** A Church's knowledge against its quotas (a null limit: none). */
export const knowledgeUsageSchema = z
    .object({
        documents: z.int(),
        storedBytes: z.int(),
        embeddingTokens: z.int(),
        quota: knowledgeQuota,
    })
    .meta({ id: "KnowledgeUsage" });
export type KnowledgeUsage = z.infer<typeof knowledgeUsageSchema>;
/** Share of a knowledge quota at which the Church's administrators are warned. */
export const knowledgeQuotaAlerts = [80, 100] as const;
/**
 * The embedding model whose vectors answer Church knowledge (`serving`, null: the first verified model routed for
 * embeddings), the one a confirmed switch is rebuilding the index for, until its atomic cutover, and the one a rebuild
 * stopped for because a source does not fit its context.
 */
const knowledgeIndex = z.object({ serving: id.nullable(), building: id.nullable(), stopped: id.nullable().default(null) });
const chain = z.object({ override: id.nullable(), fallbacks: z.array(id).max(10) });
const settings = z.object({
    enabled: z.boolean(),
    localOnly: z.boolean(),
    primary: id.nullable(),
    hosted: limits,
    custom: limits,
    routes: z.partialRecord(z.enum(purposes), chain),
    safeguards: safeguards
        .extend({ taskBatch: safeguards.shape.taskBatch.default(50), taskMaximum: safeguards.shape.taskMaximum.default(200) })
        .default(defaultSafeguards),
    usage: usageSettings.default(defaultUsage),
    retention: retention.default(defaultRetention),
    knowledgeQuota: knowledgeQuota.default(defaultKnowledgeQuota),
});
export const changeSchema = z
    .discriminatedUnion("op", [
        modelSettings.extend({ op: z.literal("save"), apiKey: z.string().trim().min(1).max(4096).nullable().optional() }),
        z.object({ op: z.literal("remove"), id }),
        settings.partial().extend({
            op: z.literal("configure"),
            safeguards: safeguards.partial().optional(),
            usage: usageSettings.extend({ limits: budget.partial() }).partial().optional(),
            retention: retention.partial().optional(),
            knowledgeQuota: knowledgeQuota.partial().optional(),
        }),
        z.object({ op: z.literal("probe"), id, check: z.enum(checks), acceptCharges: z.literal(true) }),
        /** Rebuilds the Church knowledge index with this embedding model, after its estimated cost was shown */
        z.object({ op: z.literal("reindex"), id, acceptCost: z.literal(true) }),
    ])
    .meta({ id: "AssistantInstanceChange" });
export type Change = z.infer<typeof changeSchema>;
const status = modelSettings.extend({
    passed: z.partialRecord(z.enum(checks), z.boolean()),
    formats: z.array(z.string()),
    reportedContext: tokens.optional(),
    reportedOutput: tokens.optional(),
    vectorSize: z.int().optional(),
});
export const configSchema = settings.extend({
    models: z.array(status.extend({ secret: z.string().nullable() })),
    removed: z.array(z.object({ id, deletedAt: z.iso.datetime() })),
    knowledgeIndex: knowledgeIndex.default({ serving: null, building: null, stopped: null }),
});
export type Config = z.infer<typeof configSchema>;
export type Model = Config["models"][number];
const notice = z.object({ en: z.string(), "pt-BR": z.string(), "es-419": z.string() });
export const aiSchema = settings
    .extend({
        models: z.array(status.extend({ hasKey: z.boolean(), local: z.boolean() })),
        updatedAt: z.iso.datetime(),
        chargeWarning: z.string(),
        localizedChargeWarning: notice,
        available: z.object({ text: z.boolean(), voice: z.boolean(), knowledge: z.boolean() }),
        knowledgeIndex,
    })
    .meta({ id: "AssistantInstance" });
/**
 * The Church knowledge index: the model answering now, the one routed for embeddings (a difference asks for a
 * rebuild), a rebuild in progress, and what rebuilding for the routed model would cost (null: provider pricing unknown).
 */
export const knowledgeIndexSchema = z
    .object({
        serving: id.nullable(),
        routed: id.nullable(),
        building: id.nullable(),
        /** The model a rebuild stopped for: a source does not fit its context */
        stopped: id.nullable(),
        progress: z.object({ done: z.int(), total: z.int() }).nullable(),
        estimate: z.object({ model: id, tokens: z.int(), cost: z.number().nullable(), currency: z.string() }).nullable(),
    })
    .meta({ id: "KnowledgeIndex" });
export type KnowledgeIndexStatus = z.infer<typeof knowledgeIndexSchema>;

const identity = z.object({
    knowledge: z.boolean(),
    enabled: z.boolean(),
    name: z.string().trim().min(1).max(80),
    greeting: z.string().trim().max(500),
    tone: z.string().trim().max(250),
    instructions: z.string().trim().max(4000),
    information: z.string().trim().max(4000),
    support: z.string().trim().max(300),
    /** The Church's own safeguards (a missing one follows the Instance); the whole set is replaced on change */
    safeguards: safeguards.omit({ taskBatch: true, taskMaximum: true }).partial().strict(),
    /** The Church's own monthly limits (a missing one follows the Instance; never above its caps) */
    budget: budget.partial().strict(),
    /** How each operation is confirmed in the Church (a missing one follows the shipped default); `{}` restores them */
    policies: z.partialRecord(z.enum(operationNames), z.enum(confirmationModes)),
    /** How long a confirmation waits for the Person's approval, in minutes */
    confirmationMinutes: z.int().min(1).max(1440),
    /** The Church's shorter retention, in days (a missing one follows the Instance; never above its maximums) */
    retention: retention.partial().strict(),
});
export const churchAssistantChange = identity.partial().strict().meta({ id: "ChurchAssistantChange" });
export const churchAssistantSchema = identity
    .extend({
        updatedAt: z.iso.datetime(),
        instanceEnabled: z.boolean(),
        knowledgeStatus: z.enum(["ready", "modelRequired", "vectorRequired"]),
        /** The Instance's safeguards: ceilings for the Church's operational limits and caps, defaults for the rest */
        instanceSafeguards: safeguards,
        /** The Instance's monthly limits (caps for the Church's) and reporting currency */
        instanceBudget: budget,
        /** The Instance's maximum retention: the Church may only shorten it */
        instanceRetention: retention,
        currency: z.string(),
        /** This month so far, and whether new AI requests are suspended until `suspendedUntil` */
        month: z.object({
            tokens: z.number(),
            cost: z.number(),
            incomplete: z.boolean(),
            suspendedUntil: z.iso.datetime().nullable(),
        }),
    })
    .meta({ id: "ChurchAssistant" });
export type Identity = z.infer<typeof identity>;

export const assistantAccessChange = z
    .union([
        z.strictObject({ accepted: z.boolean() }),
        z.strictObject({ preferences: z.string().trim().min(1).max(2000).nullable() }),
        z.strictObject({ optOut: z.boolean() }),
        /** Erases the Person's assistant memory on the Link: every conversation summary and their preferences */
        z.strictObject({ clearMemory: z.literal(true) }),
    ])
    .meta({ id: "AssistantAccessChange" });
export type AccessChange = z.infer<typeof assistantAccessChange>;
export const assistantAccessSchema = z
    .object({
        id: z.string(),
        churchId: z.string(),
        churchName: z.string(),
        churchSlug: z.string(),
        name: z.string(),
        support: z.string(),
        eligible: z.boolean(),
        /** The Link's own Person may chat on it now (a Guardian manages it, never chats as the Person) */
        canChat: z.boolean(),
        accepted: z.boolean(),
        preferences: z.string().nullable(),
        optOut: z.boolean(),
        disclosure: z.string(),
        localizedDisclosure: notice,
        updatedAt: z.iso.datetime(),
        minor: z.boolean(),
        guardian: z.boolean(),
        personName: z.string(),
        available: z.boolean(),
        /** Voice notes can be transcribed for this Link now */
        voice: z.boolean(),
        /** Until when AI requests are paused after repeated unrelated requests (null when they are not) */
        blockedUntil: z.iso.datetime().nullable(),
        /** The inbound caps of this Link: longest message, longest and largest voice note */
        caps: safeguards.pick({ maxCharacters: true, maxAudioSeconds: true, maxAudioMegabytes: true }),
    })
    .meta({ id: "AssistantAccess" });

// Conversations on the web (and the native app): private to the Person, on one of their Links.
export const conversationsQuery = paginationQuery.extend({ q: z.string().trim().max(100).optional() });
export type ConversationsQuery = z.infer<typeof conversationsQuery>;
export const conversationCreate = z
    .strictObject({ title: z.string().trim().max(120).optional() })
    .meta({ id: "AssistantConversationCreate" });
export const conversationChange = z
    .strictObject({ title: z.string().trim().max(120), pinned: z.boolean() })
    .partial()
    .meta({ id: "AssistantConversationChange" });
export const conversationSchema = z
    .object({
        id: z.string(),
        title: z.string(),
        pinned: z.boolean(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({ id: "AssistantConversation" });
/** What the request is about on screen: only ids, each checked against what the Person may see before it is used. */
export const pageContext = z.strictObject({ serviceId: z.uuid().optional(), ministryId: z.uuid().optional() });
export const messageCreate = z
    // The Link's own cap (4,000 characters by default) is checked by the service.
    .strictObject({ content: z.string().trim().min(1).max(20000), context: pageContext.optional(), background: z.boolean().optional() })
    .meta({ id: "AssistantMessageCreate" });
export const messageChange = z
    .strictObject({ rating: z.union([z.literal(1), z.literal(-1), z.null()]) })
    .meta({ id: "AssistantMessageChange" });
/**
 * A rich result shown with a reply, built in Advenia from what a tool returned (never by the model), with its texts
 * already in the Person's language. `href` is always a path inside Advenia: a screen or an authorized download. A
 * source's `url` is the only link outside it: the official guide or authorized web page an answer cites.
 */
const blockTitle = z.string();
const path = z.string().regex(/^\/(?!\/)/);
export const blockSchema = z
    .discriminatedUnion("type", [
        z.object({
            type: z.literal("table"),
            title: blockTitle,
            columns: z.array(z.string()),
            rows: z.array(z.array(z.string())),
        }),
        z.object({
            type: z.literal("list"),
            title: blockTitle,
            items: z.array(z.object({ label: z.string(), detail: z.string().optional(), href: path.optional() })),
        }),
        z.object({
            type: z.literal("calendar"),
            title: blockTitle,
            /** The month shown first (`YYYY-MM`) */
            month: z.string(),
            events: z.array(
                z.object({
                    date: z.iso.date(),
                    time: z.string().optional(),
                    label: z.string(),
                    detail: z.string().optional(),
                    href: path.optional(),
                }),
            ),
        }),
        z.object({
            type: z.literal("chart"),
            title: blockTitle,
            unit: z.string().optional(),
            bars: z.array(z.object({ label: z.string(), value: z.number() })),
        }),
        z.object({
            type: z.literal("confirmation"),
            /** An action awaiting the Person's approval: its current state comes from the confirmations endpoints */
            id: z.string(),
            title: blockTitle,
        }),
        z.object({
            type: z.literal("sources"),
            title: blockTitle,
            /** A warning about every source listed (an official guide for a release no longer supported) */
            notice: z.string().optional(),
            items: z.array(
                z.object({
                    label: z.string(),
                    /** The page or section cited */
                    detail: z.string().optional(),
                    url: z.url({ protocol: /^https?$/ }).optional(),
                }),
            ),
        }),
        z.object({
            type: z.literal("download"),
            title: blockTitle,
            files: z.array(z.object({ label: z.string(), format: z.enum(["pdf", "xlsx", "csv"]), href: path })),
        }),
    ])
    .meta({ id: "AssistantBlock" });
export type Block = z.infer<typeof blockSchema>;

export const messageSchema = z
    .object({
        id: z.string(),
        role: z.enum(["user", "assistant"]),
        content: z.string(),
        /** Rich results of the reply's tool calls, shown after its text (empty for a request or a text-only reply) */
        blocks: z.array(blockSchema),
        status: z.enum(["streaming", "complete", "stopped", "interrupted"]),
        rating: z.union([z.literal(1), z.literal(-1)]).nullable(),
        /** A reply read with access the Person no longer holds (a former Ministry leadership): its text and results are hidden */
        restricted: z.boolean(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({ id: "AssistantMessage" });
export type ConversationCreate = z.infer<typeof conversationCreate>;
export type ConversationChange = z.infer<typeof conversationChange>;
export type MessageCreate = z.infer<typeof messageCreate>;
export type PageContext = z.infer<typeof pageContext>;
/** A conversation and a message as the API answers them (JSON: dates as ISO strings) */
export type ConversationJson = z.infer<typeof conversationSchema>;
export type MessageJson = z.infer<typeof messageSchema>;
export type AccessJson = z.infer<typeof assistantAccessSchema>;

/** A voice note's transcript, for the Person to review and edit before sending it. */
export const transcriptSchema = z.object({ text: z.string() }).meta({ id: "AssistantTranscript" });
/** The voice note's declared length in seconds (the recorder knows it; the audio is never transcoded to measure it) */
export const transcriptionQuery = z.object({ seconds: z.coerce.number().positive().max(86400) });

// Usage and cost reports: a period of local dates (Instance time zone), at most a year.
const localDate = z.iso.date();
export const usageQuery = z.object({ from: localDate, to: localDate }).meta({ id: "AssistantUsageQuery" });
export type UsageQuery = z.infer<typeof usageQuery>;
/**
 * What a set of AI calls used. `cost` sums the known costs in the reporting currency; it is null (unavailable, never
 * zero) when none of the calls has one, and `incomplete` flags a total some call's cost is missing from.
 */
const figures = z.object({
    requests: z.int(),
    tokens: z.int(),
    inputTokens: z.int(),
    outputTokens: z.int(),
    cachedTokens: z.int(),
    embeddingTokens: z.int(),
    audioSeconds: z.number(),
    cost: z.number().nullable(),
    /** Some of the cost is a local-model estimate, not a reported charge */
    estimated: z.boolean(),
    incomplete: z.boolean(),
});
export type UsageFigures = z.infer<typeof figures>;
const usageReportBase = z.object({
    from: localDate,
    to: localDate,
    currency: z.string(),
    total: figures,
    daily: z.array(figures.extend({ date: localDate })),
    monthly: z.array(figures.extend({ month: z.string() })),
    models: z.array(figures.extend({ provider: z.string(), model: z.string() })),
    channels: z.array(figures.extend({ channel: z.string() })),
    features: z.array(figures.extend({ feature: z.string() })),
});
export const churchUsageReportSchema = usageReportBase
    .extend({ /** The Church's knowledge now, against its quotas (embeddings: this month) */ knowledge: knowledgeUsageSchema })
    .meta({ id: "AssistantChurchUsageReport" });
export const instanceUsageReportSchema = usageReportBase
    .extend({
        /** Instance usage: before a Church is chosen, Instance administration and probes; in no Church's figures */
        instance: figures,
        churches: z.array(
            figures.extend({
                id: z.string(),
                name: z.string(),
                /** Its address, which tells apart two Churches with the same name */
                slug: z.string(),
                deleted: z.boolean(),
                /** The Church's knowledge now (embeddings: this month), against `knowledgeQuota` */
                knowledge: knowledgeUsageSchema.omit({ quota: true }),
            }),
        ),
        knowledgeQuota,
    })
    .meta({ id: "AssistantInstanceUsageReport" });
export type ChurchUsageReport = z.infer<typeof churchUsageReportSchema>;
export type UsageReport = z.infer<typeof usageReportBase>;
export type InstanceUsageReport = z.infer<typeof instanceUsageReportSchema>;

// Confirmations: an action of the assistant awaiting the Person's approval, in the conversation or in Advenia.
export const confirmationStatuses = [
    "pending",
    "executing",
    "executed",
    "failed",
    "rejected",
    "expired",
    "cancelled",
    "invalidated",
] as const;
export type ConfirmationStatus = (typeof confirmationStatuses)[number];
/** Secrets an authenticated confirmation collects in its secure form, never in the conversation */
export const confirmationSecrets = ["password", "confirmation"] as const;
export const confirmationSchema = z
    .object({
        id: z.string(),
        conversationId: z.string().nullable(),
        operation: z.enum(operationNames),
        /** Where it is approved: in the conversation, or in Advenia with a signed-in session (a secure form) */
        mode: z.enum(["conversation", "authenticated"]),
        status: z.enum(confirmationStatuses),
        /** What happens, in the Person's language, as of the latest check of its target */
        title: z.string(),
        lines: z.array(z.string()),
        /** The secrets the secure form asks for (`password`, a typed `confirmation`) */
        secrets: z.array(z.enum(confirmationSecrets)),
        /** Why it was invalidated (`stale`: its target changed; `policy`: the Church now asks more) or cancelled */
        reason: z.enum(["stale", "policy", "disabled", "permission"]).nullable(),
        /** The refreshed confirmation that replaced an invalidated one */
        replacedById: z.string().nullable(),
        /** What the approved action did, or the error that stopped it */
        outcome: z.object({ ok: z.boolean(), text: z.string(), code: z.string().optional(), blocks: z.array(blockSchema) }).nullable(),
        expiresAt: z.iso.datetime(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({ id: "AssistantConfirmation" });
export type ConfirmationJson = z.infer<typeof confirmationSchema>;
export const confirmationsQuery = paginationQuery.extend({
    /** `open` (default): pending and invalidated ones still in their window; `all`: every one, newest first */
    status: z.enum(["open", "all"]).default("open"),
});
export type ConfirmationsQuery = z.infer<typeof confirmationsQuery>;
export const confirmationApproval = z
    .strictObject({
        acknowledged: z.boolean().optional(),
        /** The secrets the secure form collected (authenticated approval only) */
        secrets: z.partialRecord(z.enum(confirmationSecrets), z.string().max(200)).optional(),
    })
    .meta({ id: "AssistantConfirmationApproval" });
export type ConfirmationApproval = z.infer<typeof confirmationApproval>;

export const taskStatus = z.enum(["running", "paused", "limit", "review", "cancelled", "complete", "hardLimit", "forbidden", "failed"]);
export const activeStatuses: z.infer<typeof taskStatus>[] = ["running", "paused", "limit", "review"];
export const activeTask = (status: z.infer<typeof taskStatus>) => activeStatuses.includes(status);
export const tasksQuery = paginationQuery.extend({ active: z.stringbool().optional() });
export const taskControl = z
    .discriminatedUnion("action", [
        z.strictObject({ action: z.enum(["pause", "resume", "cancel", "undo"]) }),
        z.strictObject({ action: z.literal("correct"), content: z.string().trim().min(1).max(20000) }),
    ])
    .meta({ id: "AssistantTaskControl" });
export type TaskControl = z.infer<typeof taskControl>;
export const taskSchema = z
    .object({
        id: z.string(),
        conversationId: z.string().nullable(),
        title: z.string(),
        request: z.string(),
        status: taskStatus,
        count: z.int(),
        allowance: z.int(),
        busy: z.boolean(),
        answer: z.string(),
        correction: z.string().nullable(),
        updatedAt: z.iso.datetime(),
        steps: z.array(
            z.object({
                label: z.string(),
                effect: z.enum(["read", "changed", "irreversible", "approval", "reversible", "conflict", "undone", "failed"]),
                conflicts: z.int(),
                confirmationId: z.string().optional(),
            }),
        ),
    })
    .meta({ id: "AssistantTask" });
export type Task = z.infer<typeof taskSchema>;

// ── Registered WhatsApp groups ───────────────────────────────────────────────

/** A group's provider identifier (EvolutionAPI: its JID) */
export const groupProviderId = evolutionGroupJid;
const groupRestrictions = {
    /** Ministries the assistant may act on there (empty: no restriction); they only narrow the sender's own */
    ministryIds: z.array(z.uuid()).max(100),
    /** Operations the assistant may use there (empty: no restriction); they only narrow the sender's own */
    operations: z.array(z.enum(operationNames)).max(operationNames.length),
};
export const groupCreate = z
    .strictObject({ providerId: groupProviderId, ...groupRestrictions, enabled: z.boolean() })
    .partial({ ministryIds: true, operations: true, enabled: true })
    .meta({ id: "AssistantGroupCreate" });
export type GroupCreate = z.infer<typeof groupCreate>;
export const groupChange = z
    .strictObject({ ...groupRestrictions, enabled: z.boolean() })
    .partial()
    .meta({ id: "AssistantGroupChange" });
export type GroupChange = z.infer<typeof groupChange>;
export const groupSchema = z
    .object({
        id: z.string(),
        provider: z.enum(["evolution"]),
        providerId: z.string(),
        /** The name when registered or last listed: a label, never what authorizes the group */
        name: z.string(),
        enabled: z.boolean(),
        ministryIds: z.array(z.string()),
        operations: z.array(z.enum(operationNames)),
        createdAt: z.date(),
        updatedAt: z.date(),
    })
    .meta({ id: "AssistantGroup" });
export const providerGroupSchema = z
    .object({
        providerId: z.string(),
        name: z.string(),
        size: z.number().int().nullable(),
        /** The registered group with this identifier, if any */
        groupId: z.string().nullable(),
    })
    .meta({ id: "AssistantProviderGroup" });

/** How a language's last synchronization went (`never`: not tried yet, never stored) */
export const guideResults = ["synced", "failed", "missing", "never"] as const;
export const guideErrors = [
    "DOCS_UNREACHABLE",
    "DOCS_BLOCKED",
    "DOCS_TOO_LARGE",
    "DOCS_REDIRECTS",
    "DOCS_TIMEOUT",
    "DOCS_INVALID",
] as const;
/**
 * The Instance's official documentation cache: the installed Advenia release and, per language, the documented release
 * it holds (`compatible`: it applies to the installed release, the only case it is used), how many guide sections, and
 * how the last synchronization went (`missing`: nothing online applies to this release; `never`: not tried yet).
 */
export const guidesStatusSchema = z
    .object({
        installedRelease: z.string(),
        site: z.url(),
        languages: z.array(
            z.object({
                locale: z.string(),
                release: z.string().nullable(),
                discontinued: z.boolean(),
                guides: z.int(),
                compatible: z.boolean(),
                result: z.enum(guideResults),
                error: z.enum(guideErrors).nullable(),
                attemptedAt: z.iso.datetime().nullable(),
                syncedAt: z.iso.datetime().nullable(),
            }),
        ),
    })
    .meta({ id: "AssistantGuidesStatus" });
export type GuidesStatus = z.infer<typeof guidesStatusSchema>;

export const categoryInput = z.strictObject({ title: z.string().trim().min(1).max(160) });
export const sourceInput = categoryInput.extend({
    categoryId: z.uuid(),
    text: z.string().trim().min(1).max(100000).optional(),
    question: z.string().trim().min(1).max(500).nullable().optional(),
    uploadId: z.uuid().optional(),
    /** A public web page to read (instead of text or a document), refreshed every `refreshMinutes` (at least an hour) */
    url: z
        .url({ protocol: /^https?$/ })
        .max(2000)
        .refine((value) => URL.canParse(value) && !new URL(value).username && !new URL(value).password)
        .optional(),
    refreshMinutes: z.int().min(60).max(43200).optional(),
    visibility: z.enum(["church", "ministries", "leaders", "administrators", "persons"]),
    targets: z.array(z.uuid()).max(200).optional(),
    published: z.boolean(),
    startsAt: z.iso.datetime().nullable().optional(),
    endsAt: z.iso.datetime().nullable().optional(),
    priority: z.int().min(0).max(100).optional(),
});
export type SourceInput = z.infer<typeof sourceInput>;
export const previewInput = z.strictObject({ question: z.string().trim().min(2).max(500), drafts: z.boolean() });
export const knowledgeCategoriesQuery = paginationQuery.extend({ sort: sortQuery(["title", "updatedAt"], "title:asc") });
export const knowledgeSourcesQuery = paginationQuery.extend({
    sort: sortQuery(["title", "status", "priority", "updatedAt"], "updatedAt:desc"),
    /** Only the changes awaiting a Church administrator's approval (`pending`), or only approved ones */
    approval: z.enum(["pending", "approved"]).optional(),
});
export const knowledgeHistoryQuery = paginationQuery.extend({ sort: sortQuery(["createdAt"], "createdAt:desc") });
export type KnowledgeHistoryQuery = z.infer<typeof knowledgeHistoryQuery>;
export const knowledgeFetchErrors = ["blocked", "redirects", "timeout", "size", "unreachable", "unsupported", "empty"] as const;
export const delegateModes = ["direct", "approval"] as const;
export const delegateInput = z
    .strictObject({ categoryId: z.uuid(), personId: z.uuid(), mode: z.enum(delegateModes) })
    .meta({ id: "KnowledgeDelegateInput" });
export const delegateChange = z.strictObject({ mode: z.enum(delegateModes) }).meta({ id: "KnowledgeDelegateChange" });
export const delegateView = z
    .object({
        id: z.uuid(),
        categoryId: z.uuid(),
        personId: z.uuid(),
        /** The Person's current name */
        name: z.string(),
        mode: z.enum(delegateModes),
        updatedAt: z.iso.datetime(),
    })
    .meta({ id: "KnowledgeDelegate" });
export const knowledgeHistoryEntry = z
    .object({
        id: z.string(),
        /** `knowledgeCategory.create`, `knowledgeSource.approve`, `knowledgeDelegate.delete`… */
        action: z.string(),
        entity: z.string().nullable(),
        entityId: z.string().nullable(),
        /** Who did it: null for the system; a name of null once they were removed from the Church */
        user: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
        metadata: z.unknown(),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: "KnowledgeHistoryEntry" });

export type KnowledgeCategoriesQuery = z.infer<typeof knowledgeCategoriesQuery>;
export type KnowledgeSourcesQuery = z.infer<typeof knowledgeSourcesQuery>;
export const categoryView = categoryInput.extend({ id: z.uuid(), updatedAt: z.iso.datetime() }).meta({ id: "KnowledgeCategory" });
export const sourceView = sourceInput
    .omit({ uploadId: true, url: true, refreshMinutes: true })
    .extend({
        id: z.uuid(),
        updatedAt: z.iso.datetime(),
        text: z.string().nullable(),
        status: z.enum(["pending", "ready", "failed"]),
        approval: z.enum(["approved", "pending"]),
        url: z.string().nullable(),
        refreshMinutes: z.int().nullable(),
        checkedAt: z.iso.datetime().nullable(),
        fetchedAt: z.iso.datetime().nullable(),
        fetchError: z.enum(knowledgeFetchErrors).nullable(),
        revision: z.int(),
        /** The source is an uploaded document (never its storage location) */
        file: z.boolean(),
        /** The targeted Persons or Ministries that still exist, with their names */
        targetNames: z.array(z.object({ id: z.uuid(), name: z.string() })),
    })
    .meta({ id: "KnowledgeSource" });
/** A source in a list: its text, question and targets are read one source at a time. */
export const sourceSummaryView = sourceView
    .omit({ text: true, question: true, targets: true, targetNames: true })
    .meta({ id: "KnowledgeSourceSummary" });
export const knowledgeAnswerView = z.object({ content: z.string(), blocks: z.array(blockSchema) }).meta({ id: "KnowledgeAnswer" });

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;
/** What the form of the Church's assistant shows: its limits and policies have forms of their own. */
export const assistantIdentityForm = (t: ValidationT) => {
    const text = (max: number) => z.string().trim().max(max, t("maxLength", { max }));
    return z.object({
        enabled: z.boolean(),
        knowledge: z.boolean(),
        name: text(80).min(1, t("required")),
        greeting: text(500),
        tone: text(250),
        instructions: text(4000),
        information: text(4000),
        support: text(300),
    });
};
export const assistantPreferencesForm = (t: ValidationT) =>
    z.object({
        preferences: z
            .string()
            .trim()
            .max(2000, t("maxLength", { max: 2000 })),
    });
export const knowledgeCategoryForm = (t: ValidationT) =>
    z.object({
        title: z
            .string()
            .trim()
            .min(1, t("required"))
            .max(160, t("maxLength", { max: 160 })),
    });
/** What each kind of source holds in its form. */
const knowledgeContentForms = (t: ValidationT) => ({
    text: z.object({
        question: z.string().max(500, t("maxLength", { max: 500 })),
        text: z
            .string()
            .min(1, t("required"))
            .max(100000, t("maxLength", { max: 100000 })),
    }),
    file: z.object({ uploadId: z.string().optional(), file: z.boolean() }).refine(({ uploadId, file }) => uploadId || file, {
        path: ["uploadId"],
        message: t("required"),
    }),
    url: z.object({
        url: z
            .string()
            .min(1, { error: t("required"), abort: true })
            .pipe(z.url({ protocol: /^https?$/, message: t("urlInvalid") }).max(2000, t("maxLength", { max: 2000 }))),
        refreshHours: z.int(t("required")).min(1, t("knowledgeRefreshMinimum")).max(720, t("knowledgeRefreshMaximum")),
    }),
});
/**
 * The source form. Validity is typed as wall time in the person's time zone (`2026-12-19T19:30`) and sent as UTC;
 * `kind` says which content is saved, the only one checked, while the others keep what was typed. `file` says the source
 * already holds a document, which a new upload replaces.
 */
export const knowledgeSourceForm = (t: ValidationT) =>
    knowledgeCategoryForm(t)
        .extend({
            categoryId: z.string().min(1, t("required")),
            kind: z.enum(["text", "file", "url"]),
            question: z.string().trim(),
            text: z.string().trim(),
            uploadId: z.string().optional(),
            file: z.boolean(),
            url: z.string().trim(),
            refreshHours: z.union([z.number(), z.nan()]),
            visibility: z.enum(["church", "ministries", "leaders", "administrators", "persons"]),
            targets: z.array(z.string()).max(200, t("maxLength", { max: 200 })),
            startsAt: z.string(),
            endsAt: z.string(),
            priority: z.int(t("required")).min(0).max(100),
            published: z.boolean(),
        })
        .superRefine((value, issues) => {
            for (const { path, message } of knowledgeContentForms(t)[value.kind].safeParse(value).error?.issues ?? [])
                issues.addIssue({ code: "custom", path, message });
            if ((value.visibility === "ministries" || value.visibility === "persons") && !value.targets.length)
                issues.addIssue({ code: "custom", path: ["targets"], message: t("knowledgeTargetsRequired") });
            if (value.startsAt && value.endsAt && value.startsAt >= value.endsAt)
                issues.addIssue({ code: "custom", path: ["endsAt"], message: t("knowledgeEndBeforeStart") });
        });
export const knowledgePreviewForm = (t: ValidationT) =>
    z.object({
        question: z
            .string()
            .trim()
            .min(2, t("required"))
            .max(500, t("maxLength", { max: 500 })),
        drafts: z.boolean(),
    });
