import { churchIdentity } from "./access";
import { Prisma } from "@prisma/client";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueue, enqueueMany, transactionJobOptions } from "@/lib/jobs";
import { BlockedAddressError, FetchLimitError, fetchBounded } from "@/lib/webhooks/http";
import type { knowledgeFetchErrors } from "./schemas";

// Configured web page sources of a Church's knowledge: each page is read through the SSRF-checked bounded fetch (at most
// 3 redirects, every hop's address checked after DNS resolution, 15 s and 5 MB by default), its text kept as the
// source's snapshot. A refresh re-embeds only when the extracted text changed; a failed one keeps the last snapshot
// answering and records why.

export type FetchError = (typeof knowledgeFetchErrors)[number];
/** How often a web page is read again when its editor sets nothing: daily. */
export const defaultRefreshMinutes = 1440;
/** Text kept from one page: what a source typed by hand may hold. */
const maxText = 100000;

class PageFailure extends Error {
    constructor(readonly code: FetchError) {
        super(code);
    }
}

function failureOf(error: unknown): FetchError {
    if (error instanceof PageFailure) return error.code;
    if (error instanceof BlockedAddressError) return "blocked";
    if (error instanceof FetchLimitError)
        return ({ size: "size", redirects: "redirects", timeout: "timeout", protocol: "blocked" } as const)[error.reason];
    return "unreachable";
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decode(text: string) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
        if (name[0] !== "#") return entities[name.toLowerCase()] ?? whole;
        const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : " ";
    });
}
const strip = (html: string) => html.replace(/<[^>]*>/g, " ");

/**
 * The readable text of an HTML page: scripts, styles and markup dropped, headings kept as Markdown headings (so a
 * citation names its section) and blocks as lines.
 */
export function htmlText(html: string) {
    const text = html
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(script|style|noscript|template|svg|head|iframe|object)\b[\s\S]*?<\/\1\s*>/gi, " ")
        .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_, level: string, inner: string) => {
            const heading = decode(strip(inner)).replace(/\s+/g, " ").trim();
            return heading ? `\n${"#".repeat(Number(level))} ${heading}\n` : "\n";
        })
        .replace(/<\/?(br|p|div|li|tr|section|article|header|footer|main|ul|ol|table|blockquote|pre)\b[^>]*>/gi, "\n");
    return decode(strip(text))
        .split("\n")
        .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
        .filter(Boolean)
        .join("\n");
}

/** Reads a page: only an origin the tests trust may be local, never another host a redirect leads to. */
async function readPage(url: string) {
    const answer = await fetchBounded(new URL(url), {
        timeoutMs: env.ASSISTANT_FETCH_TIMEOUT_SECONDS * 1000,
        maxBytes: Math.floor(env.ASSISTANT_FETCH_MAX_MB * 1024 * 1024),
        maxRedirects: 3,
        headers: { accept: "text/html, text/markdown, text/plain;q=0.9" },
        allowPrivate: (target) => env.ASSISTANT_WEB_ALLOW_LOCAL_ORIGINS.includes(target.origin),
    });
    if (answer.status !== 200) throw new PageFailure("unreachable");
    const type = answer.contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
    const text =
        type === "text/html" || type === "application/xhtml+xml"
            ? htmlText(answer.body)
            : type === "text/plain" || type === "text/markdown"
              ? answer.body.trim()
              : null;
    if (text === null) throw new PageFailure("unsupported");
    if (!text) throw new PageFailure("empty");
    return text.slice(0, maxText);
}

/** The `assistant.fetch` job: reads a web source again and indexes its text only when it changed. */
export async function fetchSource({ id }: { id: string }) {
    const row = await db.knowledgeSource.findFirst({
        where: { id, url: { not: null }, ...notDeleted, category: { ...notDeleted, church: { ...notDeleted, active: true } } },
        select: { url: true, text: true, revision: true, status: true, category: { select: { church: { select: { assistant: true } } } } },
    });
    // A Church that turned its knowledge off reads no page: turning it on again leaves the cron to catch up.
    if (!row?.url || !churchIdentity(row.category.church.assistant).knowledge) return;
    const checkedAt = new Date();
    // The same page and revision as read: an edit in between (another address) wins.
    const where = { id, url: row.url, revision: row.revision, ...notDeleted };
    let text: string;
    try {
        text = await readPage(row.url);
    } catch (error) {
        // The last snapshot keeps answering; a page never read is failed. Keep updatedAt so an open form still saves.
        const code = failureOf(error);
        await db.$executeRaw`
            UPDATE "knowledgeSource"
            SET "checkedAt" = ${checkedAt}, "fetchError" = ${code},
                status = CASE WHEN text IS NULL THEN 'failed' ELSE status END
            WHERE id = ${id} AND url = ${row.url} AND revision = ${row.revision} AND "deletedAt" IS NULL`;
        return;
    }
    if (text === row.text && row.status !== "failed") {
        await db.$executeRaw`
            UPDATE "knowledgeSource"
            SET "checkedAt" = ${checkedAt}, "fetchedAt" = ${checkedAt}, "fetchError" = NULL
            WHERE id = ${id} AND url = ${row.url} AND revision = ${row.revision} AND "deletedAt" IS NULL`;
        return;
    }
    // The first read fills the revision saved with the address, and a retry after a failed index re-queues it: neither
    // changes text a person already saw, so updatedAt stays. A refresh that changed an existing snapshot moves revision
    // and updatedAt so an edit that would overwrite it conflicts.
    if (row.text === null || text === row.text) {
        await db.$transaction(async (tx) => {
            const count = await tx.$executeRaw`
                UPDATE "knowledgeSource"
                SET text = ${text}, status = 'pending', "checkedAt" = ${checkedAt}, "fetchedAt" = ${checkedAt}, "fetchError" = NULL
                WHERE id = ${id} AND url = ${row.url} AND revision = ${row.revision} AND "deletedAt" IS NULL`;
            if (count) await enqueue("assistant.index", { id, revision: row.revision }, transactionJobOptions(tx));
        });
        return;
    }
    const revision = row.revision + 1;
    await db.$transaction(async (tx) => {
        const { count } = await tx.knowledgeSource.updateMany({
            where,
            data: { text, revision, status: "pending", checkedAt, fetchedAt: checkedAt, fetchError: null },
        });
        if (count) await enqueue("assistant.index", { id, revision }, transactionJobOptions(tx));
    });
}

/** The `assistant.refresh` cron: queues every web source whose refresh interval has passed since its last attempt. */
export async function refreshDueSources() {
    const due = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT s.id FROM "knowledgeSource" s JOIN "knowledgeCategory" c ON c.id=s."categoryId" JOIN church h ON h.id=c."churchId"
        WHERE s.url IS NOT NULL AND s."deletedAt" IS NULL AND c."deletedAt" IS NULL AND h."deletedAt" IS NULL AND h.active
          AND h.assistant->>'knowledge'='true'
          AND (s."checkedAt" IS NULL OR s."checkedAt" + make_interval(mins => coalesce(s."refreshMinutes", ${defaultRefreshMinutes})) <= now())
        ORDER BY s."checkedAt" NULLS FIRST LIMIT 500`);
    if (due.length) await enqueueMany("assistant.fetch", due);
}
