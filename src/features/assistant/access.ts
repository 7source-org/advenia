import { dedicatedChurch } from "@/features/assistant/whatsapp-routing";
import { roleUnchanged } from "@/lib/auth/permissions";
import { localizedDisclosure } from "./notices";
import { eraseAssistantMemory } from "./lifecycle";
import type { Actor } from "@/lib/auth";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import type { Prisma } from "@prisma/client";
import { resolveChurchContext, type ChurchContext } from "@/features/churches/service";
import { toPrismaPage, type PaginationQuery } from "@/lib/api/pagination";
import { effectiveNames, lockChurch } from "@/features/persons/service";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { authorize, authorizeInSession } from "@/lib/auth/authorize";
import { db, notDeleted } from "@/lib/db";
import { vectorReady } from "./vectors";
import { unindexedSources } from "./knowledge-access";
import { enqueueMany, transactionJobOptions } from "@/lib/jobs";
import { readAI } from "./config";
import { availability, modelsInUse } from "./gateway";
import { activeBlock, checkChurchSafeguards, effectiveSafeguards } from "./safeguards";
import { defaultConfirmationMinutes } from "./operations";
import { capKeys, churchAssistantChange, type AccessChange, type Config, type Identity, type Retention } from "./schemas";
import { checkChurchBudget, checkCostsKnown, churchMonth } from "./usage";

type Tx = Prisma.TransactionClient;
const pick = <T extends object, K extends keyof T>(value: T, keys: K[]) =>
    Object.fromEntries(keys.map((key) => [key, value[key]])) as Pick<T, K>;
const defaults: Identity = {
    enabled: false,
    knowledge: false,
    name: "Gabriel",
    greeting: "",
    tone: "",
    instructions: "",
    information: "",
    support: "",
    safeguards: {},
    budget: {},
    policies: {},
    confirmationMinutes: defaultConfirmationMinutes,
    retention: {},
};
export const churchIdentity = (value: Prisma.JsonValue) => ({ ...defaults, ...churchAssistantChange.parse(value ?? {}) });
async function instanceState(tx: Tx) {
    const { config } = await readAI(tx);
    const available = availability(config);
    return {
        enabled: config.enabled && available.text,
        voice: config.enabled && available.voice,
        safeguards: config.safeguards,
        usage: config.usage,
        models: modelsInUse(config),
        config,
    };
}

/** The Church's month so far, as its settings show it. */
async function monthView(churchId: string, config: Config) {
    const month = await churchMonth(churchId, config);
    return { ...month, suspendedUntil: month.suspendedUntil?.toISOString() ?? null };
}

async function churchSettings(tx: Tx, context: ChurchContext) {
    const { actor, church } = context;
    authorizeInSession(await resolveChurchContext(actor, { id: church.id }, tx), "church:administer");
    const row = await tx.church.findFirst({ where: { id: church.id, ...notDeleted }, select: { assistant: true, updatedAt: true } });
    if (!row) throw ApiError.notFound();
    const instance = await instanceState(tx);
    const knowledgeStatus = !(await vectorReady(tx))
        ? ("vectorRequired" as const)
        : !instance.enabled || !availability(instance.config).knowledge
          ? ("modelRequired" as const)
          : ("ready" as const);
    return {
        settings: {
            ...churchIdentity(row.assistant),
            updatedAt: row.updatedAt,
            instanceEnabled: instance.enabled,
            knowledgeStatus,
            instanceSafeguards: instance.safeguards,
            instanceBudget: instance.usage.limits,
            instanceRetention: instance.config.retention,
            currency: instance.usage.currency,
        },
        instance,
    };
}
/** Whether a Church's knowledge is on and may index now; for its editors, who need not administer the Church. */
export async function knowledgeState(churchId: string, tx: Tx = db) {
    const row = await tx.church.findFirst({ where: { id: churchId, ...notDeleted }, select: { assistant: true } });
    const instance = await instanceState(tx);
    const ready = (await vectorReady(tx)) && instance.enabled && availability(instance.config).knowledge;
    return { knowledge: !!row && churchIdentity(row.assistant).knowledge, ready };
}
export async function getChurchAssistant(context: ChurchContext) {
    authorizeInSession(context, "church:administer");
    const { settings, instance } = await churchSettings(db, context);
    return { ...settings, month: await monthView(context.church.id, instance.config) };
}
export async function updateChurchAssistant(context: ChurchContext, input: Partial<Identity>, expected?: Date) {
    authorizeInSession(context, "church:administer");
    const id = context.church.id;
    return db
        .$transaction(async (tx) => {
            await lockChurch(tx, id);
            const { settings, instance } = await churchSettings(tx, context);
            const {
                updatedAt,
                knowledgeStatus,
                instanceEnabled,
                instanceSafeguards,
                instanceBudget,
                instanceRetention,
                currency,
                ...current
            } = settings;
            if (expected && +expected !== +updatedAt) throw ApiError.preconditionFailed();
            if (input.enabled && !instanceEnabled) throw ApiError.conflict("Enable AI on the Instance first", "AI_DISABLED");
            if (input.knowledge && !current.knowledge) {
                if (knowledgeStatus === "vectorRequired")
                    throw ApiError.conflict("Install pgvector and rerun the assistant_vectors migration", "AI_VECTOR_REQUIRED");
                if (knowledgeStatus === "modelRequired")
                    throw ApiError.conflict("Verify an allowed embedding model first", "AI_EMBEDDING_REQUIRED");
            }
            if (input.safeguards) checkChurchSafeguards(instanceSafeguards, input.safeguards);
            if (input.retention && Object.entries(input.retention).some(([key, days]) => days > instanceRetention[key as keyof Retention]))
                throw ApiError.badRequest("Retention above the Instance maximum", "AI_RETENTION_CEILING");
            if (input.budget) {
                checkChurchBudget(instanceBudget, input.budget);
                if (input.budget.amount != null) checkCostsKnown(instance.models, instance.usage);
            }
            const assistant = { ...current, ...input };
            const version = nextUpdatedAt(updatedAt);
            const result = await tx.church.updateMany({ where: { id, ...notDeleted, updatedAt }, data: { assistant, updatedAt: version } });
            if (!result.count) throw ApiError.preconditionFailed();
            // Indexing skips a Church whose knowledge is off: sources saved or left pending meanwhile resume now.
            if (assistant.knowledge && !current.knowledge)
                await enqueueMany("assistant.index", await unindexedSources(tx, id), transactionJobOptions(tx));
            // Record the shorter deadline even if nobody opens the chat before the next policy change.
            if (assistant.confirmationMinutes < current.confirmationMinutes) {
                await tx.$executeRaw`
                    UPDATE "assistantConfirmation" AS c
                    SET "expiresAt" = c."createdAt" + ${assistant.confirmationMinutes} * interval '1 minute',
                        "updatedAt" = CURRENT_TIMESTAMP
                    FROM "link" AS l
                    WHERE c."linkId" = l.id AND l."churchId" = ${id}
                      AND c.status IN ('pending', 'invalidated')
                      AND c."expiresAt" > c."createdAt" + ${assistant.confirmationMinutes} * interval '1 minute'
                `;
            }
            await audit(
                {
                    action: "church.assistant-updated",
                    churchId: id,
                    entity: "church",
                    entityId: id,
                    userId: context.actor.userId,
                    // Policies are operation names and modes: what changed, never anyone's data.
                    metadata: {
                        fields: Object.keys(input),
                        ...(input.budget && { budget: input.budget }),
                        ...(input.policies && { policies: input.policies }),
                        ...(input.confirmationMinutes && { confirmationMinutes: input.confirmationMinutes }),
                        ...(input.retention && { retention: input.retention }),
                    },
                },
                tx,
            );
            return {
                ...assistant,
                knowledgeStatus,
                instanceEnabled,
                instanceSafeguards,
                instanceBudget,
                instanceRetention,
                currency,
                updatedAt: version,
                config: instance.config,
            };
        })
        .then(async ({ config, ...settings }) => ({ ...settings, month: await monthView(id, config) }));
}

const linkSelect = {
    id: true,
    churchId: true,
    personId: true,
    updatedAt: true,
    active: true,
    guardianName: true,
    consentState: true,
    assistantAcceptedAt: true,
    assistantPreferences: true,
    assistantOptOut: true,
    assistantBlockedUntil: true,
    person: { select: { userId: true } },
    church: { select: { active: true, name: true, slug: true, requireConsent: true, assistant: true } },
} as const;
type Link = Prisma.LinkGetPayload<{ select: typeof linkSelect }>;
async function visibleLinks(tx: Tx, actor: Actor): Promise<Prisma.LinkWhereInput> {
    authorizeInSession(actor, "assistant:personal");
    const user = await tx.user.findUnique({ where: { id: actor.userId }, select: { emailVerified: true, email: true } });
    if (!user) throw ApiError.unauthorized();
    return {
        church: { ...notDeleted },
        OR: [
            { person: { userId: actor.userId } },
            ...(user.emailVerified ? [{ guardianName: { not: null }, guardianEmail: user.email.toLowerCase() }] : []),
        ],
    };
}
type Instance = Awaited<ReturnType<typeof instanceState>>;
function describe(link: Link, instance: Instance, actor: Actor, names: Map<string, string>) {
    const enabled = instance.enabled;
    const guardian = link.person.userId !== actor.userId;
    const settings = churchIdentity(link.church.assistant);
    const accepted = !!link.assistantAcceptedAt;
    const available =
        enabled &&
        settings.enabled &&
        link.active &&
        link.church.active &&
        !isAwaitingConsent(link.church.requireConsent, link.consentState);
    const eligible = available && accepted && !link.assistantOptOut;
    return {
        id: link.id,
        churchId: link.churchId,
        churchName: link.church.name,
        churchSlug: link.church.slug,
        name: settings.name,
        support: settings.support,
        eligible,
        canChat: eligible && !guardian,
        accepted,
        preferences: guardian ? null : link.assistantPreferences,
        optOut: link.assistantOptOut,
        disclosure: localizedDisclosure.en,
        localizedDisclosure,
        updatedAt: link.updatedAt,
        minor: !!link.guardianName,
        guardian,
        personName: names.get(link.personId) ?? "",
        available,
        voice: eligible && instance.voice,
        blockedUntil: activeBlock(link.assistantBlockedUntil),
        caps: pick(effectiveSafeguards(instance.safeguards, settings.safeguards), capKeys),
    };
}
async function access(tx: Tx, actor: Actor, id: string) {
    const link = await tx.link.findFirst({ where: { id, ...(await visibleLinks(tx, actor)) }, select: linkSelect });
    if (!link) throw ApiError.notFound();
    return describe(link, await instanceState(tx), actor, await effectiveNames([link.personId], tx));
}
export async function listAssistantAccess(actor: Actor, query: PaginationQuery) {
    const where = await visibleLinks(db, actor);
    const [links, total, instance] = await Promise.all([
        db.link.findMany({ where, select: linkSelect, orderBy: { id: "asc" }, ...toPrismaPage(query) }),
        db.link.count({ where }),
        instanceState(db),
    ]);
    const names = await effectiveNames(links.map((l) => l.personId));
    return { data: links.map((link) => describe(link, instance, actor, names)), pagination: { ...query, total } };
}
/** WhatsApp never inherits Guardian visibility or a web session. Recheck the current phone for every tool. */
export async function privateLinks(actor: Actor, id?: string) {
    authorize(actor, "assistant:personal");
    if (actor.via !== "whatsapp" || !actor.whatsapp) throw ApiError.forbidden();
    const { phone, connection } = actor.whatsapp;
    const evolution = dedicatedChurch(connection);
    const [people, user, links, instance] = await Promise.all([
        db.person.findMany({ where: { phone }, take: 2, select: { userId: true } }),
        db.user.findUnique({ where: { id: actor.userId }, select: { role: true, banned: true } }),
        db.link.findMany({
            where: {
                id,
                person: { userId: actor.userId, phone },
                church: {
                    ...notDeleted,
                    whatsappProvider: evolution ? "evolution" : "meta",
                    ...(evolution && { id: evolution }),
                },
            },
            select: linkSelect,
            orderBy: { id: "asc" },
        }),
        instanceState(db),
    ]);
    if (people.length !== 1 || people[0]?.userId !== actor.userId || !user || user.banned || !roleUnchanged(actor, user.role))
        throw ApiError.forbidden();
    return links.map((link) => describe(link, instance, actor, new Map())).filter((link) => link.canChat);
}
export async function getAssistantAccess(actor: Actor, id: string) {
    return access(db, actor, id);
}
export async function updateAssistantAccess(actor: Actor, id: string, input: AccessChange, expected?: Date) {
    const { churchId } = await access(db, actor, id);
    return db.$transaction(async (tx) => {
        await lockChurch(tx, churchId);
        const state = await access(tx, actor, id);
        if (expected && +expected !== +state.updatedAt) throw ApiError.preconditionFailed();
        const data: Prisma.LinkUpdateManyMutationInput = { updatedAt: nextUpdatedAt(state.updatedAt) };
        if (state.guardian && !("accepted" in input)) throw ApiError.forbidden();
        if ("accepted" in input) {
            if (input.accepted && state.minor && !state.guardian)
                throw ApiError.forbidden("The current Guardian must authorize", "AI_GUARDIAN");
            if (input.accepted && !state.available) throw ApiError.conflict("Assistant unavailable", "AI_DISABLED");
            data.assistantAcceptedAt = input.accepted ? new Date() : null;
            // Revoking erases what the assistant keeps of the Person here, and stops what it was doing for them.
            if (!input.accepted) data.assistantPreferences = null;
            if (!input.accepted && state.accepted) await eraseAssistantMemory(tx, id, churchId);
        } else if ("preferences" in input) {
            if (input.preferences && !state.accepted) throw ApiError.conflict("Acceptance required", "AI_ACCEPTANCE");
            data.assistantPreferences = input.preferences;
        } else if ("clearMemory" in input) {
            await tx.assistantSummary.deleteMany({ where: { linkId: id } });
            data.assistantPreferences = null;
        } else data.assistantOptOut = input.optOut;
        const result = await tx.link.updateMany({ where: { id, updatedAt: state.updatedAt }, data });
        if (!result.count) throw ApiError.preconditionFailed();
        await audit(
            {
                action: "assistant.access-updated",
                userId: actor.userId,
                entity: "link",
                entityId: id,
                churchId,
                metadata: {
                    fields: Object.keys(input),
                    guardian: state.guardian,
                    ...("accepted" in input ? { accepted: input.accepted } : {}),
                },
            },
            tx,
        );
        return access(tx, actor, id);
    });
}
