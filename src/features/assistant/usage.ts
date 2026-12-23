import { Temporal } from "@js-temporal/polyfill";
import { Prisma } from "@prisma/client";
import { recordAssistantBudgetNotice } from "@/features/notifications/operator-notices";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { recipientLocale } from "@/lib/email";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueueMany, transactionJobOptions } from "@/lib/jobs";
import { readAI } from "./config";
import type { AIResult } from "./gateway";
import { churchAssistantChange, knowledgeQuotaAlerts, type Budget, type Config, type Model } from "./schemas";

// Usage and cost of every AI call, and the monthly limits it counts toward. Months and days follow the Instance time zone. A Church's limits are the Instance's, lowered by the
// Church; reaching one with automatic suspension refuses new AI requests until the next month or a higher limit.

type Tx = Prisma.TransactionClient;
export const usageChannels = ["web", "whatsapp", "instance"] as const;
export const usageFeatures = ["conversation", "screening", "summary", "transcription", "embedding", "probe"] as const;
export type UsageChannel = (typeof usageChannels)[number];
export type UsageFeature = (typeof usageFeatures)[number];

/** Who an AI call is for: a Church (`churchId`) or the Instance (null), on which channel and for what. */
export type UsageScope = { churchId: string | null; channel: UsageChannel; feature: UsageFeature; audioSeconds?: number };
export const instanceScope = (feature: UsageFeature): UsageScope => ({ churchId: null, channel: "instance", feature });
export const chatScope = (actor: { via: string }, churchId: string, feature: UsageFeature, audioSeconds?: number): UsageScope => ({
    churchId,
    channel: actor.via === "whatsapp" ? "whatsapp" : "web",
    feature,
    ...(audioSeconds !== undefined && { audioSeconds }),
});

const zone = () => env.APP_DEFAULT_TIMEZONE;

/** The month (`YYYY-MM`) an instant falls in, in the Instance time zone. */
export const monthOf = (at: Date) =>
    Temporal.Instant.fromEpochMilliseconds(+at).toZonedDateTimeISO(zone()).toPlainDate().toPlainYearMonth().toString();

/** The first instant of a local date in the Instance time zone. */
export const startOfDay = (date: Temporal.PlainDate) => new Date(date.toZonedDateTime(zone()).epochMilliseconds);

function monthBounds(month: string) {
    const first = Temporal.PlainYearMonth.from(month).toPlainDate({ day: 1 });
    return { start: startOfDay(first), end: startOfDay(first.add({ months: 1 })) };
}

/** A Church's limits in force: the lower of each of the Instance's and the Church's, every alert of both, suspension if either asks. */
export function effectiveBudget(instance: Budget, church: Partial<Budget>): Budget {
    const lower = (a: number | null, b: number | null | undefined) => (b == null ? a : a === null ? b : Math.min(a, b));
    return {
        tokens: lower(instance.tokens, church.tokens),
        amount: lower(instance.amount, church.amount),
        alerts: [...new Set([...instance.alerts, ...(church.alerts ?? [])])].toSorted((a, b) => a - b),
        suspend: instance.suspend || !!church.suspend,
    };
}

/** Refuses a Church limit above the Instance's cap. */
export function checkChurchBudget(instance: Budget, church: Partial<Budget>) {
    const above = (["tokens", "amount"] as const).filter((key) => {
        const cap = instance[key];
        const own = church[key];
        return cap !== null && own != null && own > cap;
    });
    if (above.length) throw ApiError.badRequest("A Church limit is above the Instance cap", "AI_BUDGET_ABOVE_CAP", { fields: above });
}

/**
 * Whether every model in use has a cost in the reporting currency, so an amount limit can be enforced: a local
 * estimate, or charges it reports in a currency that converts (the reporting one, or one with a rate).
 */
export function costsKnown(models: Model[], usage: Config["usage"]) {
    const converts = (currency = "USD") => currency === usage.currency || usage.rates[currency] !== undefined;
    return models.every((model) => model.estimate?.perMillionTokens !== undefined || (model.passed.charges && converts(model.currency)));
}
export function checkCostsKnown(models: Model[], usage: Config["usage"]) {
    if (!costsKnown(models, usage))
        throw ApiError.conflict("The models in use do not report charges: set a token limit or a local estimate", "AI_COSTS_UNREPORTED");
}

async function churchBudget(churchId: string, config: Config, tx: Tx) {
    // adr-0004: allow-deleted — a deleted Church's calls still count toward the month they were made in
    const row = await tx.church.findUnique({ where: { id: churchId }, select: { assistant: true } });
    return effectiveBudget(config.usage.limits, churchAssistantChange.parse(row?.assistant ?? {}).budget ?? {});
}

/**
 * A Church's known tokens and cost this month, and whether a cost is missing from it. Only costs recorded in the
 * current reporting currency add up; one recorded in another (before the currency changed) counts as missing.
 */
export async function monthTotals(churchId: string, month: string, currency: string, tx: Tx = db) {
    const { start, end } = monthBounds(month);
    const where = { churchId, createdAt: { gte: start, lt: end } };
    const [tokens, cost, missing] = await Promise.all([
        tx.assistantUsage.aggregate({ where, _sum: { tokens: true } }),
        tx.assistantUsage.aggregate({ where: { ...where, reportingCurrency: currency }, _sum: { cost: true } }),
        tx.assistantUsage.findFirst({
            where: { ...where, OR: [{ cost: null }, { reportingCurrency: { not: currency } }] },
            select: { id: true },
        }),
    ]);
    return { tokens: tokens._sum.tokens ?? 0, cost: Number(cost._sum.cost ?? 0), incomplete: missing !== null };
}

const reached = (budget: Budget, totals: { tokens: number; cost: number }) =>
    (budget.tokens !== null && totals.tokens >= budget.tokens) || (budget.amount !== null && totals.cost >= budget.amount);

/** The embedding tokens a Church's knowledge used this month (an Instance-wide index rebuild is the Instance's). */
export async function monthEmbeddingTokens(churchId: string, tx: Tx = db, now = new Date()) {
    const { start, end } = monthBounds(monthOf(now));
    const result = await tx.assistantUsage.aggregate({
        where: { churchId, feature: "embedding", createdAt: { gte: start, lt: end } },
        _sum: { tokens: true },
    });
    return result._sum.tokens ?? 0;
}

/** This month's embedding tokens of several Churches, in one query: a Church without any is left out. */
export async function monthEmbeddingTokensAcross(churchIds: string[], now = new Date()) {
    const { start, end } = monthBounds(monthOf(now));
    const rows = await db.assistantUsage.groupBy({
        by: ["churchId"],
        where: { churchId: { in: churchIds }, feature: "embedding", createdAt: { gte: start, lt: end } },
        _sum: { tokens: true },
    });
    return new Map(rows.map((row) => [row.churchId!, row._sum.tokens ?? 0]));
}

/** A Church's month so far, and until when new AI requests are suspended (null when they are not). */
export async function churchMonth(churchId: string, config?: Config, now = new Date()) {
    const settings = config ?? (await readAI()).config;
    const month = monthOf(now);
    const [budget, totals] = await Promise.all([
        churchBudget(churchId, settings, db),
        monthTotals(churchId, month, settings.usage.currency),
    ]);
    return { ...totals, suspendedUntil: budget.suspend && reached(budget, totals) ? monthBounds(month).end : null };
}

/** Refuses a new AI request of a Church whose monthly limit suspended it; history stays readable. */
export async function assertWithinBudget(churchId: string | null, config?: Config) {
    if (!churchId) return;
    const { suspendedUntil } = await churchMonth(churchId, config);
    if (suspendedUntil)
        throw new ApiError(403, "AI_BUDGET_SUSPENDED", "The assistant is suspended for this Church until its monthly limit renews", {
            until: suspendedUntil.toISOString(),
        });
}

/**
 * The cost of a call in the reporting currency, in decimal arithmetic: the reported charge at today's rate, else the
 * local estimate (of a transcription, by the declared length of its audio).
 */
function costOf(config: Config, model: Model, scope: UsageScope, result: AIResult) {
    const currency = model.currency ?? "USD";
    const rate = currency === config.usage.currency ? 1 : (config.usage.rates[currency] ?? null);
    if (result.charge !== undefined) {
        const charge = new Prisma.Decimal(result.charge);
        return { charge, currency, rate, cost: rate === null ? null : charge.mul(rate), estimated: false };
    }
    const estimate = model.estimate;
    const cost =
        scope.feature === "transcription"
            ? estimate?.perAudioMinute !== undefined && scope.audioSeconds !== undefined
                ? new Prisma.Decimal(scope.audioSeconds).div(60).mul(estimate.perAudioMinute)
                : null
            : estimate?.perMillionTokens !== undefined && result.tokens !== undefined
              ? new Prisma.Decimal(result.tokens).mul(estimate.perMillionTokens).div(1000000)
              : null;
    return { charge: null, currency: null, rate: null, cost, estimated: cost !== null };
}

type BudgetEvent =
    | { event: "threshold"; percent: number }
    | { event: "suspended" }
    | { event: "gap" }
    /** A share of the monthly knowledge embedding quota reached */
    | { event: "knowledge"; percent: number };

/**
 * Records one AI call, then (for a Church) tells its administrators what the call changed in its month: a threshold
 * reached, a suspension, or the start of a reporting gap (a metric an active limit needs went missing), told once until
 * a later call reports it again.
 */
export async function recordUsage(
    config: Config,
    model: Model,
    scope: UsageScope,
    result: AIResult,
    /** `partial`: a reply that broke before the provider reported its usage; never a reporting gap */
    { partial = false }: { partial?: boolean } = {},
) {
    const price = costOf(config, model, scope, result);
    const tokens = result.tokens ?? null;
    const data = {
        churchId: scope.churchId,
        channel: scope.channel,
        feature: scope.feature,
        provider: model.kind,
        model: model.model,
        inputTokens: result.inputTokens ?? null,
        outputTokens: result.outputTokens ?? null,
        cachedTokens: result.cachedTokens ?? null,
        tokens,
        embeddingTokens: scope.feature === "embedding" ? tokens : null,
        audioSeconds: scope.audioSeconds ?? null,
        ...price,
        reportingCurrency: config.usage.currency,
        createdAt: new Date(),
    };
    const churchId = scope.churchId;
    if (!churchId) return void (await db.assistantUsage.create({ data, select: { id: true } }));
    await db.$transaction(async (tx) => {
        const now = data.createdAt;
        const month = monthOf(now);
        await tx.assistantBudgetState.createMany({ data: { churchId, month }, skipDuplicates: true });
        // One call at a time per Church, so a threshold, suspension or gap is told once.
        const [state] = await tx.$queryRaw<
            { month: string; alerted: number[]; knowledgeAlerted: number[]; suspended: boolean; gap: boolean }[]
        >`
            SELECT "month", "alerted", "knowledgeAlerted", "suspended", "gap" FROM "assistantBudgetState" WHERE "churchId" = ${churchId} FOR UPDATE`;
        await tx.assistantUsage.create({ data, select: { id: true } });
        const fresh = state!.month === month;
        const alerted = fresh ? state!.alerted : [];
        let suspended = fresh && state!.suspended;
        let gap = state!.gap;
        const budget = await churchBudget(churchId, config, tx);
        const totals = await monthTotals(churchId, month, config.usage.currency, tx);
        const events: BudgetEvent[] = [];
        // The metrics this call must report for the Church's limits: its cost, and its tokens (a transcription has none).
        const needsCost = budget.amount !== null;
        const needsTokens = budget.tokens !== null && scope.feature !== "transcription";
        const missing = (needsCost && price.cost === null) || (needsTokens && tokens === null);
        // Only a call that had to report a metric opens or closes the gap: open while they stay missing.
        if (!needsCost && budget.tokens === null) gap = false;
        else if (!partial && (needsCost || needsTokens)) {
            if (missing && !gap) events.push({ event: "gap" });
            gap = missing;
        }
        const share = Math.max(
            budget.tokens !== null ? totals.tokens / budget.tokens : 0,
            budget.amount !== null ? totals.cost / budget.amount : 0,
        );
        const crossed = budget.alerts.filter((percent) => share * 100 >= percent && !alerted.includes(percent));
        if (crossed.length) events.push({ event: "threshold", percent: Math.max(...crossed) });
        if (budget.suspend && reached(budget, totals) && !suspended) {
            suspended = true;
            events.push({ event: "suspended" });
        }
        const knowledgeAlerted = fresh ? state!.knowledgeAlerted : [];
        const quota = config.knowledgeQuota.embeddingTokens;
        const used = scope.feature === "embedding" && quota !== null ? await monthEmbeddingTokens(churchId, tx, now) : 0;
        const knowledge =
            quota === null
                ? []
                : knowledgeQuotaAlerts.filter((percent) => (100 * used) / quota >= percent && !knowledgeAlerted.includes(percent));
        if (knowledge.length) events.push({ event: "knowledge", percent: Math.max(...knowledge) });
        await tx.assistantBudgetState.update({
            where: { churchId },
            data: { month, alerted: [...alerted, ...crossed], knowledgeAlerted: [...knowledgeAlerted, ...knowledge], suspended, gap },
        });
        if (events.length) await tell(tx, churchId, events);
    });
}

/**
 * Tells the Church's administrators (in the app and by e-mail) every event, and the Instance administrators (by e-mail)
 * a suspension or a reporting gap. Audited with the event alone.
 */
async function tell(tx: Tx, churchId: string, events: BudgetEvent[]) {
    const church = await tx.church.findFirst({ where: { id: churchId, ...notDeleted }, select: { name: true, slug: true } });
    if (!church) return;
    const administrators = await tx.user.findMany({
        where: { role: "admin", OR: [{ banned: false }, { banned: null }] },
        select: { email: true, locale: true },
    });
    for (const event of events) {
        // eslint-disable-next-line advenia/no-query-in-loop -- at most three events per call (threshold, suspension, gap)
        await recordAssistantBudgetNotice(tx, churchId, event);
        // eslint-disable-next-line advenia/no-query-in-loop -- at most three events per call
        await audit({ action: "church.assistant-budget-alerted", entity: "church", entityId: churchId, churchId, metadata: event }, tx);
        if (event.event === "threshold" || event.event === "knowledge") continue;
        // At a lower priority than the queue's other e-mails: many administrators must not hold back a person's invitation
        await enqueueMany(
            "email.send",
            administrators.map(({ email, locale }) => ({
                template: "assistant-budget-alert" as const,
                to: email,
                locale: recipientLocale({ locale }),
                props: { church: church.name, event: event.event, url: `${env.NEXT_PUBLIC_APP_URL}/churches/ai/usage` },
            })),
            transactionJobOptions(tx),
            { priority: -1 },
        );
    }
}
