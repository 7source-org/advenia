import { Temporal } from "@js-temporal/polyfill";
import { Prisma } from "@prisma/client";
import { createTranslator } from "next-intl";
import type { ChurchContext } from "@/features/churches/service";
import { reportCsv } from "@/features/reports/csv";
import { reportFormatOf } from "@/features/reports/format";
import { reportLabels } from "@/features/reports/labels";
import { reportPdf } from "@/features/reports/pdf";
import { MAX_REPORT_DAYS, REPORT_FORMATS, REPORT_MEDIA_TYPES, type ReportFileFormat, type ReportFormat } from "@/features/reports/schemas";
import type { ReportCell, ReportDocument, ReportRow } from "@/features/reports/tables";
import { reportXlsx } from "@/features/reports/xlsx";
import { isLocale, type Locale } from "@/i18n/config";
import { messagesFor } from "@/i18n/messages";
import type messages from "../../../messages/en.json";
import { downloadOf, type DownloadFile } from "@/lib/api/download";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorizeInSession } from "@/lib/auth/authorize";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import { readAI } from "./config";
import { usagePeriodProblem } from "./usage-period";
import {
    usageQuery,
    type ChurchUsageReport,
    type InstanceUsageReport,
    type UsageReport,
    type UsageFigures,
    type UsageQuery,
} from "./schemas";
import { startOfDay } from "./usage";
import { knowledgeUsageAcross, knowledgeUsageOf } from "./knowledge";

// Usage and cost reports: an Instance administrator's across Churches with Instance usage apart, a Church
// administrator's of their own Church. Days and months follow the Instance time zone; costs are in the reporting
// currency at the rates locked when each call was recorded. A missing cost is unavailable, never zero, and marks every
// total it belongs to incomplete for good.

type Group = {
    day: string;
    churchId: string | null;
    provider: string;
    model: string;
    channel: string;
    feature: string;
    requests: number;
    tokens: bigint | null;
    inputTokens: bigint | null;
    outputTokens: bigint | null;
    cachedTokens: bigint | null;
    embeddingTokens: bigint | null;
    audioSeconds: number | null;
    cost: Prisma.Decimal | null;
    known: number;
    estimated: boolean;
};

const empty = (): UsageFigures & { known: number } => ({
    requests: 0,
    tokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    embeddingTokens: 0,
    audioSeconds: 0,
    cost: 0,
    estimated: false,
    incomplete: false,
    known: 0,
});
type Sum = ReturnType<typeof empty>;

function add(sum: Sum, group: Group) {
    sum.requests += group.requests;
    sum.tokens += Number(group.tokens ?? 0);
    sum.inputTokens += Number(group.inputTokens ?? 0);
    sum.outputTokens += Number(group.outputTokens ?? 0);
    sum.cachedTokens += Number(group.cachedTokens ?? 0);
    sum.embeddingTokens += Number(group.embeddingTokens ?? 0);
    sum.audioSeconds += group.audioSeconds ?? 0;
    sum.cost = (sum.cost ?? 0) + Number(group.cost ?? 0);
    sum.known += group.known;
    sum.estimated ||= group.estimated;
    sum.incomplete ||= group.known < group.requests;
}
/** A sum as reported: its cost unavailable when no call had one. */
function figuresOf({ known, ...sum }: Sum): UsageFigures {
    return { ...sum, cost: sum.requests > 0 && known === 0 ? null : Math.round((sum.cost ?? 0) * 1e6) / 1e6 };
}
/** The groups summed by a key, in key order. */
function byKey<K extends string>(groups: Group[], key: (group: Group) => string, name: K) {
    const sums = new Map<string, Sum>();
    for (const group of groups) {
        const id = key(group);
        if (!sums.has(id)) sums.set(id, empty());
        add(sums.get(id)!, group);
    }
    return [...sums.entries()]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([id, sum]) => ({ [name]: id, ...figuresOf(sum) }) as UsageFigures & Record<K, string>);
}
const total = (groups: Group[]) => {
    const sum = empty();
    for (const group of groups) add(sum, group);
    return figuresOf(sum);
};

function boundsOf(query: UsageQuery) {
    const problem = usagePeriodProblem(query);
    if (problem === "REPORT_PERIOD_INVALID") throw ApiError.badRequest("The period ends before it starts", problem);
    if (problem) throw ApiError.badRequest(`A Report covers at most ${MAX_REPORT_DAYS} days`, problem);
    return { start: startOfDay(Temporal.PlainDate.from(query.from)), end: startOfDay(Temporal.PlainDate.from(query.to).add({ days: 1 })) };
}

/**
 * The calls of a period, grouped by local day, Church, model, channel and feature (one Church's alone, when given).
 * Only costs recorded in the current reporting currency add up: one recorded in another counts as missing.
 */
async function groupsOf(query: UsageQuery, currency: string, churchId?: string) {
    const { start, end } = boundsOf(query);
    const church = churchId === undefined ? Prisma.empty : Prisma.sql`AND "churchId" = ${churchId}`;
    return db.$queryRaw<Group[]>`
        SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${env.APP_DEFAULT_TIMEZONE}, 'YYYY-MM-DD') AS "day",
            "churchId", "provider", "model", "channel", "feature", count(*)::int AS "requests",
            sum("tokens") AS "tokens", sum("inputTokens") AS "inputTokens", sum("outputTokens") AS "outputTokens",
            sum("cachedTokens") AS "cachedTokens", sum("embeddingTokens") AS "embeddingTokens",
            sum("audioSeconds") AS "audioSeconds", sum("cost") FILTER (WHERE "reportingCurrency" = ${currency}) AS "cost",
            count("cost") FILTER (WHERE "reportingCurrency" = ${currency})::int AS "known",
            bool_or("estimated") AS "estimated"
        FROM "assistantUsage"
        WHERE "createdAt" >= ${start} AND "createdAt" < ${end} ${church}
        GROUP BY 1, 2, 3, 4, 5, 6
        ORDER BY 1`;
}

function reportOf(query: UsageQuery, currency: string, groups: Group[]): UsageReport {
    return {
        from: query.from,
        to: query.to,
        currency,
        total: total(groups),
        daily: byKey(groups, (group) => group.day, "date"),
        monthly: byKey(groups, (group) => group.day.slice(0, 7), "month"),
        models: byKey(groups, (group) => `${group.provider}\u0000${group.model}`, "key").map(({ key, ...row }) => {
            const [provider = "", model = ""] = key.split("\u0000");
            return { provider, model, ...row };
        }),
        channels: byKey(groups, (group) => group.channel, "channel"),
        features: byKey(groups, (group) => group.feature, "feature"),
    };
}

/** Each Church with the name a report shows: its address too when another has the same name, and whether it was deleted. */
export function churchLabels<T extends { name: string; slug: string; deleted: boolean }>(churches: T[], deleted: (name: string) => string) {
    const times = new Map<string, number>();
    for (const { name } of churches) times.set(name, (times.get(name) ?? 0) + 1);
    return churches.map((church) => {
        const label = times.get(church.name)! > 1 ? `${church.name} · ${church.slug}` : church.name;
        return { ...church, label: church.deleted ? deleted(label) : label };
    });
}

const limit = { points: 20, duration: 60 };

/**
 * Everything a report request shares: its rate limit, its period's groups in the current reporting currency, and the
 * audit entry of who read which period in which format (ids, dates and the format alone).
 */
async function generate(actor: Actor, query: UsageQuery, format: ReportFormat, churchId?: string) {
    await consumeRateLimit(`assistant-usage:${actor.userId}`, limit);
    const { currency } = (await readAI()).config.usage;
    const groups = await groupsOf(query, currency, churchId);
    await audit({
        action: churchId ? "church.assistant-usage-reported" : "instance.ai-usage-reported",
        entity: churchId ? "church" : "instance",
        entityId: churchId,
        churchId,
        userId: actor.userId,
        metadata: { format, from: query.from, to: query.to },
    });
    return { groups, report: reportOf(query, currency, groups) };
}

/** Usage across the Instance: every Church apart, and Instance usage apart from all of them. */
export async function instanceUsageReport(actor: Actor, query: UsageQuery, format: ReportFormat = "json"): Promise<InstanceUsageReport> {
    authorizeInSession(actor, "instance:manage-ai");
    const { groups, report } = await generate(actor, query, format);
    const ids = [...new Set(groups.flatMap(({ churchId }) => (churchId ? [churchId] : [])))];
    // adr-0004: allow-deleted — a deleted Church's usage stays in the Instance's totals, marked as deleted
    const churches = await db.church.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, slug: true, deletedAt: true },
    });
    const names = new Map(churches.map((church) => [church.id, church]));
    const knowledge = await knowledgeUsageAcross(ids);
    return {
        ...report,
        instance: total(groups.filter(({ churchId }) => churchId === null)),
        churches: byKey(
            groups.filter(({ churchId }) => churchId !== null),
            (group) => group.churchId!,
            "id",
        )
            .map((row) => ({
                ...row,
                name: names.get(row.id)?.name ?? "",
                slug: names.get(row.id)?.slug ?? "",
                deleted: !!names.get(row.id)?.deletedAt,
                knowledge: knowledge.get(row.id) ?? { documents: 0, storedBytes: 0, embeddingTokens: 0 },
            }))
            .toSorted((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug)),
        knowledgeQuota: (await readAI()).config.knowledgeQuota,
    };
}

/** One Church's usage, for its administrators. */
export async function churchUsageReport(
    context: ChurchContext,
    query: UsageQuery,
    format: ReportFormat = "json",
): Promise<ChurchUsageReport> {
    authorizeInSession(context, "church:administer");
    const { report } = await generate(context.actor, query, format, context.church.id);
    return { ...report, knowledge: await knowledgeUsageOf(context.church.id) };
}

/** The format a usage report is served in, from the `Accept` header (JSON, CSV, xlsx or PDF). */
export const usageFormat = (accept: string | null) => reportFormatOf(accept, REPORT_FORMATS);

const FILE_CONTENT_TYPES: Record<ReportFileFormat, string> = {
    csv: `${REPORT_MEDIA_TYPES.csv}; charset=utf-8`,
    xlsx: REPORT_MEDIA_TYPES.xlsx,
    pdf: REPORT_MEDIA_TYPES.pdf,
};

/** A usage report as one table: the total, then each breakdown under its own heading row. */
async function usageDocument(report: ChurchUsageReport | InstanceUsageReport, locale: Locale, about: string): Promise<ReportDocument> {
    const t = createTranslator({ locale, messages: await messagesFor(locale), namespace: "AssistantUsage" });
    const labels = await reportLabels(locale);
    // Rounded to the currency's own minor unit (2 for BRL and USD, 0 for JPY).
    const digits =
        new Intl.NumberFormat("en", { style: "currency", currency: report.currency }).resolvedOptions().maximumFractionDigits ?? 2;
    const money = (value: number) => Math.round(value * 10 ** digits) / 10 ** digits;
    const status = (row: UsageFigures) =>
        row.cost === null ? t("unavailable") : row.incomplete ? t("incomplete") : row.estimated ? t("estimated") : null;
    const line = (label: string, item: string | null, row: UsageFigures, strong = false): ReportRow => ({
        strong,
        cells: [
            label,
            item,
            row.requests,
            row.tokens,
            row.inputTokens,
            row.outputTokens,
            row.cachedTokens,
            row.embeddingTokens,
            Math.round(row.audioSeconds / 6) / 10,
            row.cost === null ? t("unavailable") : money(row.cost),
            status(row),
        ] satisfies ReportCell[],
    });
    const instance = "instance" in report ? report : null;
    const column = (key: keyof (typeof messages)["AssistantUsage"]["columns"], type: "text" | "number", width: number) => ({
        label: t(`columns.${key}`),
        type,
        width,
    });
    return {
        heading: {
            church: about,
            title: t("title"),
            lines: [
                labels.filter("period", labels.range(labels.longDate(report.from), labels.longDate(report.to))),
                t("currency", { currency: report.currency }),
                ...(report.total.incomplete ? [t("incompleteNotice")] : []),
            ],
        },
        table: {
            dense: true,
            columns: [
                column("group", "text", 16),
                column("item", "text", 24),
                column("requests", "number", 10),
                column("tokens", "number", 12),
                column("input", "number", 12),
                column("output", "number", 12),
                column("cached", "number", 10),
                column("embedding", "number", 11),
                column("audio", "number", 10),
                column("cost", "number", 12),
                column("status", "text", 14),
            ],
            rows: [
                line(t("total"), null, report.total, true),
                ...(instance
                    ? [
                          line(t("groups.instance"), null, instance.instance),
                          ...churchLabels(instance.churches, (name) => t("deletedChurch", { name })).map(({ label, ...row }) =>
                              line(t("groups.church"), label, row),
                          ),
                      ]
                    : []),
                ...report.monthly.map((row) => line(t("groups.month"), row.month, row)),
                ...report.daily.map((row) => line(t("groups.day"), row.date, row)),
                ...report.models.map((row) => line(t("groups.model"), `${row.provider} · ${row.model}`, row)),
                ...report.channels.map((row) => line(t("groups.channel"), t(`channels.${row.channel as "web"}`), row)),
                ...report.features.map((row) => line(t("groups.feature"), t(`features.${row.feature as "conversation"}`), row)),
            ],
        },
    };
}

/**
 * A usage report as a file in the viewer's language (the report already generated and audited). `church` names the
 * Church of a Church report; an Instance report is named after the Instance.
 */
export async function usageFile(
    actor: Actor,
    report: ChurchUsageReport | InstanceUsageReport,
    format: ReportFileFormat,
    church?: { id: string; name: string; slug: string },
): Promise<DownloadFile> {
    const user = await db.user.findFirst({ where: { id: actor.userId }, select: { locale: true } });
    const locale = isLocale(user?.locale) ? user.locale : env.APP_DEFAULT_LOCALE;
    const document = await usageDocument(report, locale, church?.name ?? env.NEXT_PUBLIC_APP_NAME);
    const body =
        format === "csv"
            ? reportCsv(document.table)
            : format === "xlsx"
              ? await reportXlsx(document)
              : await reportPdf(document, await reportLabels(locale));
    const name = `assistant-usage-${church?.slug ?? "instance"}-${report.from}-${report.to}.${format}`;
    return downloadOf(body, FILE_CONTENT_TYPES[format], name);
}

/**
 * The period a report page shows: the one its address asks for or, with none, the current month so far. `refused` is why the
 * one asked for gave its place to the month: its error code, or `invalid` for what is no date.
 */
export function usagePeriod(params: Record<string, string | string[] | undefined>, now = new Date()) {
    const today = Temporal.Instant.fromEpochMilliseconds(+now).toZonedDateTimeISO(env.APP_DEFAULT_TIMEZONE).toPlainDate();
    const month: UsageQuery = { from: today.with({ day: 1 }).toString(), to: today.toString() };
    if (params.from === undefined && params.to === undefined) return { period: month, refused: null };
    const asked = usageQuery.safeParse(params);
    const refused = asked.success ? usagePeriodProblem(asked.data) : ("invalid" as const);
    return { period: asked.success && !refused ? asked.data : month, refused };
}
