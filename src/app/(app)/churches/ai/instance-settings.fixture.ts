import type { z } from "zod";
import type { aiSchema } from "@/features/assistant/schemas";

export type InstanceSettings = z.infer<typeof aiSchema>;

export const model = (id: string) => ({
    id,
    kind: "ollama" as const,
    model: "sample",
    url: "http://localhost:11434",
    passed: {},
    formats: [],
    hasKey: false,
    local: true,
});
const notice = { en: "", "pt-BR": "", "es-419": "" };
const limits = { concurrency: 2, seconds: 60 };
/** The Instance's AI settings as the API answers them, for component tests */
export const instanceSettings = {
    enabled: false,
    localOnly: false,
    primary: null,
    routes: {},
    hosted: limits,
    custom: limits,
    safeguards: {
        messagesPerMinute: 20,
        transcriptionsPerMinute: 5,
        concurrentTasks: 2,
        taskBatch: 10,
        taskMaximum: 50,
        maxCharacters: 4000,
        maxAudioSeconds: 120,
        maxAudioMegabytes: 10,
        abuseThreshold: 5,
        abuseWindowMinutes: 10,
        abuseBlockMinutes: 30,
    },
    usage: { currency: "USD", rates: {}, limits: { tokens: null, amount: null, alerts: [], suspend: false } },
    retention: { messages: 30, summaries: 90 },
    knowledgeQuota: { documents: null, totalMegabytes: null, fileMegabytes: null, embeddingTokens: null },
    models: [model("first"), model("second")],
    updatedAt: "2028-01-01T10:00:00.000Z",
    chargeWarning: "",
    localizedChargeWarning: notice,
    available: { text: false, voice: false, knowledge: false },
    knowledgeIndex: { serving: null, building: null, stopped: null },
} satisfies InstanceSettings;
