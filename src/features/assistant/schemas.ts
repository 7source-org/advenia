import { paginationQuery } from "@/lib/api/pagination";
import { z } from "zod";
export const purposes = ["conversation", "summary", "complex", "transcription", "embedding"] as const;
export const checks = ["conversation", "tools", "transcription", "embedding", "tokens", "charges"] as const;
export const kinds = ["openai", "google", "anthropic", "compatible", "ollama"] as const;
export type Purpose = (typeof purposes)[number];
export type Check = (typeof checks)[number];
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const tokens = z.int().positive().max(100000000);
const model = z.object({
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
});
const limits = z.object({ concurrency: z.int().min(1).max(100), seconds: z.int().min(1).max(600) });
const chain = z.object({ override: id.nullable(), fallbacks: z.array(id).max(10) });
const settings = z.object({
    enabled: z.boolean(),
    localOnly: z.boolean(),
    primary: id.nullable(),
    hosted: limits,
    custom: limits,
    routes: z.partialRecord(z.enum(purposes), chain),
});
export const changeSchema = z
    .discriminatedUnion("op", [
        model.extend({ op: z.literal("save"), apiKey: z.string().trim().min(1).max(4096).nullable().optional() }),
        z.object({ op: z.literal("remove"), id }),
        settings.partial().extend({ op: z.literal("configure") }),
        z.object({ op: z.literal("probe"), id, check: z.enum(checks), acceptCharges: z.literal(true) }),
    ])
    .meta({ id: "AssistantInstanceChange" });
export type Change = z.infer<typeof changeSchema>;
const status = model.extend({
    passed: z.partialRecord(z.enum(checks), z.boolean()),
    formats: z.array(z.string()),
    reportedContext: tokens.optional(),
    reportedOutput: tokens.optional(),
    vectorSize: z.int().optional(),
});
export const configSchema = settings.extend({
    models: z.array(status.extend({ secret: z.string().nullable() })),
    removed: z.array(z.object({ id, deletedAt: z.iso.datetime() })),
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
    })
    .meta({ id: "AssistantInstance" });

const identity = z.object({
    enabled: z.boolean(),
    name: z.string().trim().min(1).max(80),
    greeting: z.string().trim().max(500),
    tone: z.string().trim().max(250),
    instructions: z.string().trim().max(4000),
    information: z.string().trim().max(4000),
    support: z.string().trim().max(300),
});
export const churchAssistantChange = identity.partial().strict().meta({ id: "ChurchAssistantChange" });
export const churchAssistantSchema = identity
    .extend({ updatedAt: z.iso.datetime(), instanceEnabled: z.boolean() })
    .meta({ id: "ChurchAssistant" });
export type Identity = z.infer<typeof identity>;

export const assistantAccessChange = z
    .union([
        z.strictObject({ accepted: z.boolean() }),
        z.strictObject({ preferences: z.string().trim().min(1).max(2000).nullable() }),
        z.strictObject({ optOut: z.boolean() }),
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
    .strictObject({ content: z.string().trim().min(1).max(4000), context: pageContext.optional() })
    .meta({ id: "AssistantMessageCreate" });
export const messageChange = z
    .strictObject({ rating: z.union([z.literal(1), z.literal(-1), z.null()]) })
    .meta({ id: "AssistantMessageChange" });
export const messageSchema = z
    .object({
        id: z.string(),
        role: z.enum(["user", "assistant"]),
        content: z.string(),
        status: z.enum(["streaming", "complete", "stopped", "interrupted"]),
        rating: z.union([z.literal(1), z.literal(-1)]).nullable(),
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
