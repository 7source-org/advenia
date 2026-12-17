import { Temporal } from "@js-temporal/polyfill";
import type { Prisma } from "@prisma/client";
import { recordAssistantBudgetNotice } from "@/features/notifications/operator-notices";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { recipientLocale } from "@/lib/email";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueueMany, transactionJobOptions } from "@/lib/jobs";
import { readAI } from "./config";
import type { AIResult } from "./gateway";
import { churchAssistantChange, type Budget, type Config, type Model } from "./schemas";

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

/** Whether the models in use report charges (or carry a local estimate), so an amount limit can be enforced. */
export function costsKnown(models: Model[]) {
    return models.every((model) => model.passed.charges || model.estimate?.perMillionTokens !== undefined);
}
export function checkCostsKnown(models: Model[]) {
    if (!costsKnown(models))
        throw ApiError.conflict("The models in use do not report charges: set a token limit or a local estimate", "AI_COSTS_UNREPORTED");
}

async function churchBudget(churchId: string, config: Config, tx: Tx) {
    // adr-0004: allow-deleted — a deleted Church's calls still count toward the month they were made in
    const row = await tx.church.findUnique({ where: { id: churchId }, select: { assistant: true } });
    return effectiveBudget(config.usage.limits, churchAssistantChange.parse(row?.assistant ?? {}).budget ?? {});
}

/** A Church's known tokens and cost this month, and whether a charge is missing from it. */
export async function monthTotals(churchId: string, month: string, tx: Tx = db) {
    const { start, end } = monthBounds(month);
    const where = { churchId, createdAt: { gte: start, lt: end } };
    const [sums, missing] = await Promise.all([
        tx.assistantUsage.aggregate({ where, _sum: { tokens: true, cost: true } }),
        tx.assistantUsage.findFirst({ where: { ...where, cost: null }, select: { id: true } }),
    ]);
    return { tokens: sums._sum.tokens ?? 0, cost: Number(sums._sum.cost ?? 0), incomplete: missing !== null };
}

const reached = (budget: Budget, totals: { tokens: number; cost: number }) =>
    (budget.tokens !== null && totals.tokens >= budget.tokens) || (budget.amount !== null && totals.cost >= budget.amount);

/** A Church's month so far, and until when new AI requests are suspended (null when they are not). */
export async function churchMonth(churchId: string, config?: Config, now = new Date()) {
    const settings = config ?? (await readAI()).config;
    const month = monthOf(now);
    const [budget, totals] = await Promise.all([churchBudget(churchId, settings, db), monthTotals(churchId, month)]);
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

/** The cost of a call in the reporting currency: the reported charge at today's rate, else the local estimate. */
function costOf(config: Config, model: Model, scope: UsageScope, result: AIResult) {
    const currency = model.currency ?? "USD";
    const rate = currency === config.usage.currency ? 1 : (config.usage.rates[currency] ?? null);
    if (result.charge !== undefined)
        return { charge: result.charge, currency, rate, cost: rate === null ? null : result.charge * rate, estimated: false };
    const estimate = model.estimate;
    const cost =
        scope.feature === "transcription"
            ? estimate?.perAudioMinute !== undefined && scope.audioSeconds !== undefined
                ? (scope.audioSeconds / 60) * estimate.perAudioMinute
                : null
            : estimate?.perMillionTokens !== undefined && result.tokens !== undefined
              ? (result.tokens * estimate.perMillionTokens) / 1000000
              : null;
    return { charge: null, currency: null, rate: null, cost, estimated: cost !== null };
}

type BudgetEvent = { event: "threshold"; percent: number } | { event: "suspended" } | { event: "gap" };

/**
 * Records one AI call, then (for a Church) tells its administrators what the call changed in its month: a threshold
 * reached, a suspension, or the start of a reporting gap (a metric an active limit needs went missing), told once until
 * a later call reports it again.
 */
export async function recordUsage(config: Config, model: Model, scope: UsageScope, result: AIResult) {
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
        await tx.assistantBudgetState.createMany({ data: { scope: churchId, month }, skipDuplicates: true });
        // One call at a time per Church, so a threshold, suspension or gap is told once.
        const [state] = await tx.$queryRaw<{ month: string; alerted: number[]; suspended: boolean; gap: boolean }[]>`
            SELECT "month", "alerted", "suspended", "gap" FROM "assistantBudgetState" WHERE "scope" = ${churchId} FOR UPDATE`;
        await tx.assistantUsage.create({ data, select: { id: true } });
        const fresh = state!.month === month;
        const alerted = fresh ? state!.alerted : [];
        let suspended = fresh && state!.suspended;
        let gap = state!.gap;
        const budget = await churchBudget(churchId, config, tx);
        const totals = await monthTotals(churchId, month, tx);
        const events: BudgetEvent[] = [];
        const limited = budget.tokens !== null || budget.amount !== null;
        const missing =
            (budget.amount !== null && price.cost === null) ||
            (budget.tokens !== null && tokens === null && scope.feature !== "transcription");
        if (missing && !gap) events.push({ event: "gap" });
        // Open while the metrics stay missing; a call that reports them again closes it.
        gap = limited && missing;
        const share = Math.max(budget.tokens ? totals.tokens / budget.tokens : 0, budget.amount ? totals.cost / budget.amount : 0);
        const crossed = budget.alerts.filter((percent) => share * 100 >= percent && !alerted.includes(percent));
        if (crossed.length) events.push({ event: "threshold", percent: Math.max(...crossed) });
        if (budget.suspend && reached(budget, totals) && !suspended) {
            suspended = true;
            events.push({ event: "suspended" });
        }
        await tx.assistantBudgetState.update({
            where: { scope: churchId },
            data: { month, alerted: [...alerted, ...crossed], suspended, gap },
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
        if (event.event === "threshold") continue;
        await enqueueMany(
            "email.send",
            administrators.map(({ email, locale }) => ({
                template: "assistant-budget-alert" as const,
                to: email,
                locale: recipientLocale({ locale }),
                props: { church: church.name, event: event.event, url: `${env.NEXT_PUBLIC_APP_URL}/churches/ai/usage` },
            })),
            transactionJobOptions(tx),
        );
    }
}
