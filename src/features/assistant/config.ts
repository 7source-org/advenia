import type { Prisma } from "@prisma/client";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { configSchema, defaultKnowledgeQuota, defaultRetention, defaultSafeguards, defaultUsage, type Config, type Model } from "./schemas";
const id = "instance";
const key = () => createHash("sha256").update("assistant-credentials-v1\0").update(env.BETTER_AUTH_SECRET).digest();
export function seal(value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), iv);
    return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]).toString("base64");
}
export function credential(model: Model) {
    if (!model.secret) return undefined;
    const data = Buffer.from(model.secret, "base64");
    const cipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString();
}
export const local = (m: Model) => !!m.url && (m.kind === "ollama" || m.kind === "compatible") && env.AI_LOCAL_URLS.includes(m.url);
export async function readAI(tx: Prisma.TransactionClient = db) {
    const row = await tx.assistantInstance.findUnique({ where: { id }, select: { config: true, updatedAt: true } });
    const config: Config = row
        ? configSchema.parse(row.config)
        : {
              enabled: false,
              localOnly: false,
              models: [],
              removed: [],
              primary: null,
              routes: {},
              hosted: { concurrency: 10, seconds: 60 },
              custom: { concurrency: 2, seconds: 120 },
              safeguards: defaultSafeguards,
              usage: defaultUsage,
              retention: defaultRetention,
              knowledgeQuota: defaultKnowledgeQuota,
              knowledgeIndex: { serving: null, building: null, stopped: null },
          };
    return { config, updatedAt: row?.updatedAt ?? new Date(0) };
}
export async function persistAI(config: Config, previous: Date, operation: string, userId?: string) {
    const updatedAt = nextUpdatedAt(previous);
    await db.$transaction(async (tx) => {
        if (!previous.getTime()) await tx.assistantInstance.createMany({ data: { id, config, updatedAt: previous }, skipDuplicates: true });
        const result = await tx.assistantInstance.updateMany({ where: { id, updatedAt: previous }, data: { config, updatedAt } });
        if (!result.count) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "instance.ai-updated",
                entity: "instance",
                userId,
                metadata: {
                    operation,
                    enabled: config.enabled,
                    localOnly: config.localOnly,
                    currency: config.usage.currency,
                    limits: config.usage.limits,
                },
            },
            tx,
        );
    });
    return updatedAt;
}
