import { Prisma } from "@prisma/client";
import { locales, type Locale } from "@/i18n/config";
import type { Actor } from "@/lib/auth";
import { authorizeInSession } from "@/lib/auth/authorize";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueue } from "@/lib/jobs";
import { getLogger } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit";
import { installedRelease } from "@/lib/release";
import { BlockedAddressError, FetchLimitError, fetchBounded } from "@/lib/webhooks/http";
import type { JobPayloads } from "@/lib/jobs/definitions";
import { embeddingSession } from "./gateway";
import { instanceScope } from "./usage";
import { vectorReady } from "./vectors";
import { readAI } from "./config";
import { guideErrors, guideResults } from "./schemas";
import { compatible, indexUrls, matchRelease, parseIndex, parsePage, type GuideIndex } from "./guides-index";

// The Instance's official documentation cache: the product guides of the official documentation site,
// one copy shared by every Church, kept per language for the documented release that applies to the installed one.
// Fetching sends nothing about anyone (public pages, no cookies or credentials) and uses no AI model. Retrieval always supports
// PostgreSQL full-text search, so official guides never need an embedding model, and local-only mode never blocks them.
// A refresh that fails keeps the last copy; a copy for another major.minor is never served (checked on every read).

export type GuideTrigger = NonNullable<JobPayloads["assistant.guides"]["trigger"]>;
export type GuideError = (typeof guideErrors)[number];

/** The full-text search configuration of each language. */
const dictionaries: Record<Locale, string> = { en: "english", "pt-BR": "portuguese", "es-419": "spanish" };
/** Guides of one language an index may list (API operations included): past them the index is refused as invalid. */
const maxGuides = 3000;
/** What one language's guides may hold in all, so a sync never keeps more than this in memory. */
const maxTotalBytes = 64 * 1024 * 1024;
const pagesAtOnce = 4;
/** Sections one answer reads, each cut to a passage. */
const results = 4;
const passage = 1500;

class SyncFailure extends Error {
    constructor(readonly code: GuideError) {
        super(code);
    }
}

function failureOf(error: unknown): GuideError {
    if (error instanceof SyncFailure) return error.code;
    if (error instanceof BlockedAddressError) return "DOCS_BLOCKED";
    if (error instanceof FetchLimitError)
        return ({ size: "DOCS_TOO_LARGE", redirects: "DOCS_REDIRECTS", timeout: "DOCS_TIMEOUT", protocol: "DOCS_BLOCKED" } as const)[
            error.reason
        ];
    return "DOCS_UNREACHABLE";
}

/** GETs a public documentation file: only the configured site's own origin may be local (tests), never another host. */
async function fetchText(url: string): Promise<string | null> {
    const site = new URL(env.ASSISTANT_DOCS_URL).origin;
    const answer = await fetchBounded(new URL(url), {
        timeoutMs: env.ASSISTANT_FETCH_TIMEOUT_SECONDS * 1000,
        maxBytes: Math.floor(env.ASSISTANT_FETCH_MAX_MB * 1024 * 1024),
        headers: { accept: "text/markdown, text/plain" },
        allowPrivate: (target) => env.ASSISTANT_DOCS_ALLOW_LOCAL_URL && target.origin === site,
    });
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw new SyncFailure("DOCS_UNREACHABLE");
    return answer.body;
}

/** The index that applies to the installed release in one language (current, else the line's frozen archive). */
async function findIndex(locale: Locale, installed: string): Promise<GuideIndex | null> {
    const found: GuideIndex[] = [];
    for (const url of indexUrls(env.ASSISTANT_DOCS_URL, locale, installed)) {
        const text = await fetchText(url);
        if (text === null) continue;
        const index = parseIndex(text, env.ASSISTANT_DOCS_URL);
        // A language never takes another's guides, and an index listing none (or none on the site) never empties the cache.
        if (!index || index.language !== locale || !index.guides.length || index.guides.length > maxGuides)
            throw new SyncFailure("DOCS_INVALID");
        found.push(index);
        const match = matchRelease(installed, found);
        if (match && !match.discontinued) return match;
    }
    return matchRelease(installed, found);
}

/** Every section of an index's guides, each page checked against the index's language and release. */
async function readGuides(locale: Locale, index: GuideIndex) {
    const rows: Prisma.AssistantGuideCreateManyInput[] = [];
    let bytes = 0;
    for (let start = 0; start < index.guides.length; start += pagesAtOnce) {
        const pages = await Promise.all(index.guides.slice(start, start + pagesAtOnce).map(({ url }) => fetchText(url)));
        for (const text of pages) {
            bytes += text?.length ?? 0;
            if (bytes > maxTotalBytes) throw new SyncFailure("DOCS_TOO_LARGE");
            const page = text === null ? null : parsePage(text);
            if (!page || page.language !== locale || page.release !== index.release) throw new SyncFailure("DOCS_INVALID");
            for (const section of page.sections)
                rows.push({
                    locale,
                    release: index.release,
                    discontinued: index.discontinued,
                    title: page.title,
                    url: page.url,
                    section: section.heading,
                    content: section.content,
                    position: rows.length,
                });
        }
    }
    return rows;
}

async function guideSession() {
    if (!(await vectorReady())) return null;
    return embeddingSession(instanceScope("embedding"));
}

// Keep full-text search available during indexing and on provider failure.
async function indexGuides(locale: Locale, release: string) {
    const session = await guideSession();
    if (!session) return;
    const sections = await db.assistantGuide.findMany({
        where: { locale, release, OR: [{ embeddingModel: null }, { embeddingModel: { not: session.key } }] },
        select: { id: true, title: true, section: true, content: true },
    });
    for (const row of sections) {
        const vector = await session.encode([row.title, row.section, row.content].filter(Boolean).join("\n"));
        // eslint-disable-next-line advenia/no-query-in-loop -- persist each paid embedding before requesting the next
        await db.$executeRaw`UPDATE "assistantGuide" SET embedding=${vector}::public.halfvec, "embeddingModel"=${session.key} WHERE id=${row.id}`;
    }
}

async function syncLocale(locale: Locale, installed: string) {
    const attemptedAt = new Date();
    try {
        const index = await findIndex(locale, installed);
        if (!index) {
            // Nothing online applies to this release: the cache stays, and a copy for another release is never read.
            await db.assistantGuideSync.upsert({
                where: { locale },
                create: { locale, installed, result: "missing", attemptedAt },
                update: { installed, result: "missing", error: null, attemptedAt },
            });
            return;
        }
        const rows = await readGuides(locale, index);
        const synced = { release: index.release, discontinued: index.discontinued, guides: rows.length, installed };
        await db.$transaction(async (tx) => {
            const session = await vectorReady(tx);
            const previous = await tx.assistantGuide.findMany({ where: { locale }, select: { id: true } });

            await tx.assistantGuide.createMany({ data: rows });
            if (previous.length) {
                if (session)
                    await tx.$executeRaw`
                    UPDATE "assistantGuide" g SET embedding=p.embedding,"embeddingModel"=p."embeddingModel"
                    FROM "assistantGuide" p WHERE p.id=ANY(${previous.map((r) => r.id)}::text[])
                    AND g.locale=p.locale AND g.url=p.url AND g.title=p.title AND g.section IS NOT DISTINCT FROM p.section AND g.content=p.content
                    AND p.embedding IS NOT NULL AND g.embedding IS NULL`;
                await tx.assistantGuide.deleteMany({ where: { locale, id: { in: previous.map((r) => r.id) } } });
            }
            await tx.assistantGuideSync.upsert({
                where: { locale },
                create: { locale, ...synced, result: "synced", attemptedAt, syncedAt: attemptedAt },
                update: { ...synced, result: "synced", error: null, attemptedAt, syncedAt: attemptedAt },
            });
        });
        await indexGuides(locale, index.release).catch(async () => (await getLogger()).warn({ locale }, "guide embeddings unavailable"));
    } catch (error) {
        const code = failureOf(error);
        (await getLogger()).warn({ locale, code }, "official documentation sync failed");
        await db.assistantGuideSync.upsert({
            where: { locale },
            create: { locale, result: "failed", error: code, attemptedAt },
            update: { result: "failed", error: code, attemptedAt },
        });
    }
}

/**
 * Synchronizes every language (the `assistant.guides` job). On activation and on request it always runs; daily only
 * while the assistant is on; at startup only while it is on and a language last synced for another release (an
 * upgrade), failed or never ran.
 */
export async function syncGuides({ trigger = "daily" }: { trigger?: GuideTrigger }) {
    const installed = installedRelease();
    if (trigger === "daily" || trigger === "startup") {
        const { config } = await readAI();
        if (!config.enabled) return;
        if (trigger === "startup") {
            const current = await db.assistantGuideSync.count({ where: { installed, result: { not: "failed" } } });
            if (current === locales.length) return;
        }
    }
    for (const locale of locales) await syncLocale(locale, installed);
}

export type GuideAnswer =
    | { found: false }
    | {
          found: true;
          release: string;
          discontinued: boolean;
          guides: { title: string; section: string | null; url: string; content: string }[];
      };

/** The official guide sections that best answer a question in one language, for the installed release only. */
export async function searchGuides(locale: Locale, question: string): Promise<GuideAnswer> {
    const sync = await db.assistantGuideSync.findUnique({ where: { locale }, select: { release: true, discontinued: true } });
    if (!sync?.release || !compatible(installedRelease(), sync.release)) return { found: false };
    const words = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 16);
    if (!words.length) return { found: false };
    const dictionary = dictionaries[locale];
    const document = Prisma.sql`to_tsvector(${dictionary}::regconfig, "title" || ' ' || coalesce("section", '') || ' ' || "content")`;
    const session = await guideSession();
    const vector = await session?.encode(question).catch(() => null);
    const similarity =
        vector && session
            ? Prisma.sql`CASE WHEN "embeddingModel"=${session.key} THEN 1 - (embedding <=> ${vector}::public.halfvec) ELSE 0 END`
            : Prisma.sql`0.0`;
    const rows = await db.$queryRaw<{ title: string; section: string | null; url: string; content: string }[]>`
        SELECT "title", "section", "url", "content"
        FROM "assistantGuide", to_tsquery(${dictionary}::regconfig, ${words.join(" | ")}) AS query
        WHERE "locale" = ${locale} AND "release" = ${sync.release} AND (${document} @@ query OR ${similarity} >= 0.65)
        ORDER BY ts_rank(${document}, query) + ${similarity} DESC, "position"
        LIMIT ${results}`;
    if (!rows.length) return { found: false };
    return {
        found: true,
        release: sync.release,
        discontinued: sync.discontinued,
        guides: rows.map((row) => ({ ...row, content: row.content.slice(0, passage) })),
    };
}

/** The cache as the Instance administrator reads it: the installed release and, per language, what it holds. */
export async function guidesStatus(actor: Actor) {
    authorizeInSession(actor, "instance:manage-ai");
    return statusOf();
}

async function statusOf() {
    const installed = installedRelease();
    const rows = await db.assistantGuideSync.findMany({
        select: {
            locale: true,
            release: true,
            discontinued: true,
            guides: true,
            result: true,
            error: true,
            attemptedAt: true,
            syncedAt: true,
        },
    });
    return {
        installedRelease: installed,
        site: new URL(env.ASSISTANT_DOCS_URL).origin,
        languages: locales.map((locale) => {
            const row = rows.find((r) => r.locale === locale);
            return {
                locale,
                release: row?.release ?? null,
                discontinued: row?.discontinued ?? false,
                guides: row?.guides ?? 0,
                compatible: !!row?.release && compatible(installed, row.release),
                result: guideResults.find((result) => result === row?.result) ?? "never",
                error: guideErrors.find((error) => error === row?.error) ?? null,
                attemptedAt: row?.attemptedAt ?? null,
                syncedAt: row?.syncedAt ?? null,
            };
        }),
    };
}

/** Queues a refresh of every language at the Instance administrator's request. */
export async function refreshGuides(actor: Actor) {
    authorizeInSession(actor, "instance:manage-ai");
    await consumeRateLimit("assistant-guides:" + actor.userId, { points: 10, duration: 60 * 60 });
    await enqueue("assistant.guides", { trigger: "manual" });
    await audit({ action: "instance.guides-refresh-requested", entity: "instance", userId: actor.userId });
    return statusOf();
}

/** Queues a synchronization when the assistant is turned on. */
export const guidesOnActivation = () => enqueue("assistant.guides", { trigger: "activation" });
