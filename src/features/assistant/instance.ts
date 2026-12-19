import { localizedChargeWarning } from "./notices";
import { consumeRateLimit } from "@/lib/rate-limit";
import { availability, modelsInUse, probeModel, servingEmbedding } from "./gateway";
import { indexedWith, indexStatus, pinServing } from "./knowledge-index";
import { enqueue } from "@/lib/jobs";
import { checkCostsKnown } from "./usage";
import type { Actor } from "@/lib/auth";
import { authorizeInSession } from "@/lib/auth/authorize";
import { ApiError } from "@/lib/api/errors";
import { local, persistAI, readAI, seal } from "./config";
import type { Change, Config } from "./schemas";
import { guidesOnActivation } from "./guides";

function view(config: Config, updatedAt: Date) {
    const { removed, models, ...settings } = config;
    void removed;
    return {
        ...settings,
        available: availability(config),
        updatedAt,
        models: models.map(({ secret, ...m }) => ({ ...m, hasKey: !!secret, local: local({ ...m, secret }) })),
        chargeWarning: localizedChargeWarning.en,
        localizedChargeWarning,
    };
}
export async function getAI(actor: Actor) {
    authorizeInSession(actor, "instance:manage-ai");
    const { config, updatedAt } = await readAI();
    return view(config, updatedAt);
}
/** The Church knowledge index: the model answering, the routed one, a rebuild's progress and a switch's estimated cost. */
export async function knowledgeIndexStatus(actor: Actor) {
    authorizeInSession(actor, "instance:manage-ai");
    return indexStatus((await readAI()).config);
}

export async function changeAI(actor: Actor, input: Change, expected?: Date) {
    authorizeInSession(actor, "instance:manage-ai");
    const { config, updatedAt } = await readAI();
    if (expected && +expected !== +updatedAt) throw ApiError.preconditionFailed();
    const wasEnabled = config.enabled;
    // The model answering Church knowledge before this change: routing another one never moves the live index.
    const serving = servingEmbedding(config);
    const pinned = config.knowledgeIndex.serving !== null || (await indexedWith(config, serving));
    if (input.op === "save") {
        const { op, apiKey, ...model } = input;
        void op;
        const prior = config.models.find((m) => m.id === model.id);
        if (!!model.url !== (model.kind === "compatible" || model.kind === "ollama") || (!prior && config.models.length >= 32))
            throw ApiError.badRequest("Invalid provider configuration", "AI_CONFIGURATION");
        const secret = apiKey
            ? seal(apiKey)
            : apiKey === undefined && prior?.kind === model.kind && prior.url === model.url
              ? prior.secret
              : null;
        config.models = config.models.filter((m) => m !== prior);
        const unchanged =
            prior && prior.kind === model.kind && prior.model === model.model && prior.url === model.url && prior.secret === secret;
        const saved: Config["models"][number] = { ...model, secret, passed: {}, formats: [] };
        if (unchanged) {
            saved.passed = prior.passed;
            saved.formats = prior.formats;
            saved.reportedContext = prior.reportedContext;
            saved.reportedOutput = prior.reportedOutput;
            if (model.dimensions === prior.dimensions) saved.vectorSize = prior.vectorSize;
            else delete saved.passed.embedding;
            if (model.output !== prior.output || model.context !== prior.context) {
                for (const check of ["conversation", "tools", "tokens", "charges"] as const) delete saved.passed[check];
            }
        }
        config.models.push(saved);
    } else if (input.op === "configure") {
        const { op, safeguards, usage, retention, knowledgeQuota, ...settings } = input;
        void op;
        Object.assign(config, settings);
        config.retention = { ...config.retention, ...retention };
        config.knowledgeQuota = { ...config.knowledgeQuota, ...knowledgeQuota };
        config.safeguards = { ...config.safeguards, ...safeguards };
        if (usage) {
            const { limits, ...rest } = usage;
            config.usage = { ...config.usage, ...rest, limits: { ...config.usage.limits, ...limits } };
            if (config.usage.limits.amount !== null) checkCostsKnown(modelsInUse(config), config.usage);
        }
    } else {
        const model = config.models.find((m) => m.id === input.id);
        if (!model) throw ApiError.notFound();
        if (input.op === "reindex") {
            if (input.acceptCost !== true) throw ApiError.badRequest("Confirm the estimated cost first", "KNOWLEDGE_COST_UNCONFIRMED");
            if (!model.passed.embedding || !model.vectorSize || (config.localOnly && !local(model)))
                throw ApiError.conflict("Verify the embedding model first", "AI_EMBEDDING_REQUIRED");
            if (input.id === serving && !config.knowledgeIndex.building)
                throw ApiError.conflict("The index already uses this model", "KNOWLEDGE_INDEX_CURRENT");
            config.knowledgeIndex.building = input.id === serving ? null : input.id;
            config.knowledgeIndex.stopped = null;
        } else if (input.op === "remove") {
            config.models = config.models.filter((m) => m !== model);
            config.removed.push({ id: model.id, deletedAt: new Date().toISOString() });
            if (config.primary === input.id) config.primary = null;
            for (const route of Object.values(config.routes)) {
                if (route.override === input.id) route.override = null;
                route.fallbacks = route.fallbacks.filter((id) => id !== input.id);
            }
        } else {
            await consumeRateLimit("ai-probe:" + actor.userId, { points: 30, duration: 60 });
            await probeModel(config, updatedAt, model, input.check);
        }
    }
    const references = [config.primary, ...Object.values(config.routes).flatMap((r) => [r.override, ...r.fallbacks])];
    if (references.some((id) => id && !config.models.some((m) => m.id === id)))
        throw ApiError.badRequest("Unknown model", "AI_CONFIGURATION");
    if (!availability(config).text) {
        if (input.op === "configure" && input.enabled) throw ApiError.conflict("Verify conversation and tools first", "AI_UNVERIFIED");
        config.enabled = false;
    }
    if (pinned) pinServing(config, serving);
    // A removed model answers nothing: the index follows the routed model again, and a rebuild for it stops.
    const kept = (id: string | null) => (id && config.models.some((m) => m.id === id) ? id : null);
    config.knowledgeIndex = {
        serving: kept(config.knowledgeIndex.serving),
        building: kept(config.knowledgeIndex.building),
        stopped: kept(config.knowledgeIndex.stopped),
    };
    const saved = await persistAI(config, updatedAt, input.op, actor.userId);
    if (input.op === "reindex" && config.knowledgeIndex.building) await enqueue("assistant.reindex", {});
    // Turning the assistant on synchronizes the official documentation cache.
    if (config.enabled && !wasEnabled) await guidesOnActivation();
    return view(config, saved);
}
