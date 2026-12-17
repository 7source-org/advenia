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
        name: z.string(),
        support: z.string(),
        eligible: z.boolean(),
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
