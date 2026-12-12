import { Readable } from "node:stream";
import { Prisma } from "@prisma/client";
import { churchActsOn } from "@/features/audit/service";
import type { ChurchContext } from "@/features/churches/service";
import { recordChurchExportReadyNotice } from "@/features/notifications/operator-notices";
import { isLocale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { can } from "@/lib/auth/permissions";
import { ExportSourceChangedError, FORMAT_VERSION, createExportKey, writeChurchExport } from "@/lib/church-export-format";
import { db, notDeleted } from "@/lib/db";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { getLogger } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit";
import { deleteFile, getFile, uploadStream } from "@/lib/storage";
import { version } from "../../../package.json";
import { exportContents } from "./contents";
import {
    type ChurchExport,
    type ChurchExportContents,
    type ListChurchExportsQuery,
    type ListedChurchExport,
    type RequestChurchExportInput,
    churchExportSchema,
} from "./schemas";
import { sealKey, unsealKey } from "./sealed-key";
import { churchParts } from "./snapshot";

// Moving a Church to another Instance (ADR 0009): its export, requested and downloaded by its Church administrators,
// built by a background job. Called by the UI and by /api/v1/churches/{id}/exports.

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a ready file can be downloaded. */
const AVAILABLE_DAYS = 7;
/** Longest an export may take to read its one instant of the Church and store it, starting over included. */
const EXPORT_TIMEOUT_MS = 30 * 60 * 1000;
/** Instants of the Church an export may try: a photo, stored outside the database, may change under each of them. */
const MAX_SNAPSHOTS = 3;
/**
 * Without a change for this long, an export in progress has no job behind it anymore: longer than one run of the job
 * may take (`expireInSeconds` in src/lib/jobs/definitions.ts), and each run marks the row when it starts.
 */
const ABANDONED_MS = 2 * 60 * 60 * 1000;
/** Exports a Church administrator may request: each reads the whole Church twice. */
const REQUEST_LIMIT = { points: 3, duration: 60 * 60 };
/** Files erased by one run of the maintenance job, which runs again the next day for the rest. */
const MAX_ERASED = 1000;
const IN_PROGRESS = ["queued", "generating"] as const;

const exportSelect = {
    id: true,
    status: true,
    failureCode: true,
    size: true,
    createdAt: true,
    readyAt: true,
    expiresAt: true,
} satisfies Prisma.ChurchExportSelect;

const fileKeyOf = (exportId: string) => `church-exports/${exportId}`;

const isExpired = ({ status, expiresAt }: { status: string; expiresAt: Date | null }) =>
    status === "expired" || (status === "ready" && expiresAt !== null && expiresAt <= new Date());

const toChurchExport = (row: Prisma.ChurchExportGetPayload<{ select: typeof exportSelect }>): ChurchExport => ({
    ...row,
    // Past its time even if the maintenance job hasn't erased its file yet
    status: isExpired(row) ? "expired" : row.status,
    failureCode: churchExportSchema.shape.failureCode.parse(row.failureCode),
    size: row.size === null ? null : Number(row.size),
});

/**
 * Church administrators only, from a signed-in session: the file holds every person, minors and notes included, so a
 * leaked API key never reaches it and everyone else, the Instance administrator too, finds nothing here.
 */
function authorizeExport(context: ChurchContext) {
    if (context.actor.via !== "session") {
        throw ApiError.forbidden("A Church export requires a signed-in session", "SESSION_REQUIRED");
    }
    if (!can(context, "church:export")) throw ApiError.notFound();
}

/** What is and is not exported, in the actor's language (else the Church's): what they read before requesting one. */
export async function getChurchExportContents(context: ChurchContext): Promise<ChurchExportContents> {
    authorizeExport(context);
    const user = await db.user.findUnique({ where: { id: context.actor.userId }, select: { locale: true } });
    return exportContents(isLocale(user?.locale) ? user.locale : context.church.defaultLanguage);
}

/** The refusal of a request while another export is in progress, naming that one so whoever asked can follow it; null: none is. */
async function inProgressRefusal(churchId: string) {
    const current = await db.churchExport.findFirst({ where: { churchId, status: { in: [...IN_PROGRESS] } }, select: { id: true } });
    return current && ApiError.conflict("An export of this Church is in progress", "CHURCH_EXPORT_IN_PROGRESS", { exportId: current.id });
}

/**
 * Requests an export of the Church: one at a time, only after acknowledging what it holds. The password becomes the
 * file's key here and is forgotten; the job finds that key sealed on the row.
 */
export async function requestChurchExport(
    context: ChurchContext,
    { acknowledged, password }: RequestChurchExportInput,
): Promise<ChurchExport> {
    authorizeExport(context);
    if (!acknowledged) {
        throw ApiError.badRequest("Read what is and is not exported and send `acknowledged: true`", "CHURCH_EXPORT_NOT_ACKNOWLEDGED");
    }
    const { church, actor } = context;
    // Asked first, so a refusal doesn't cost a key derivation (the unique index still decides)
    const refusal = await inProgressRefusal(church.id);
    if (refusal) throw refusal;
    await consumeRateLimit(`church-export:${actor.userId}`, REQUEST_LIMIT);

    const sealedKey = sealKey(await createExportKey(password));
    try {
        return await db.$transaction(async (tx) => {
            const row = await tx.churchExport.create({
                data: { churchId: church.id, requestedById: actor.userId, formatVersion: FORMAT_VERSION, sealedKey },
                select: exportSelect,
            });
            await audit(
                {
                    action: "church.export.requested",
                    userId: actor.userId,
                    entity: "churchExport",
                    entityId: row.id,
                    churchId: church.id,
                    metadata: { acknowledged: true },
                },
                tx,
            );
            await enqueue("church-transfer.export", { exportId: row.id }, transactionJobOptions(tx));
            return toChurchExport(row);
        });
    } catch (error) {
        const taken = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
        throw (taken && (await inProgressRefusal(church.id))) || error;
    }
}

/** Every export of the Church, newest first, with who requested each and who downloaded it: every copy that left. */
export async function listChurchExports(context: ChurchContext, query: ListChurchExportsQuery): Promise<Paginated<ListedChurchExport>> {
    authorizeExport(context);
    const where = { churchId: context.church.id };
    const [rows, total] = await Promise.all([
        db.churchExport.findMany({
            where,
            select: { ...exportSelect, requestedById: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...toPrismaPage(query),
        }),
        db.churchExport.count({ where }),
    ]);
    const { entries, actor } = await churchActsOn(
        context.church.id,
        { action: "church.export.downloaded", entity: "churchExport", entityIds: rows.map(({ id }) => id) },
        rows.map(({ requestedById }) => requestedById),
    );
    const downloads = Map.groupBy(entries, ({ entityId }) => entityId);
    return {
        data: rows.map(({ requestedById, ...row }) => ({
            ...toChurchExport(row),
            requestedBy: actor(requestedById),
            downloads: (downloads.get(row.id) ?? []).flatMap(({ userId, createdAt }) =>
                userId ? [{ by: actor(userId), at: createdAt }] : [],
            ),
        })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

async function findExport(context: ChurchContext, id: string) {
    const row = await db.churchExport.findFirst({
        where: { id, churchId: context.church.id },
        select: { ...exportSelect, fileKey: true },
    });
    if (!row) throw ApiError.notFound("Church export not found", "CHURCH_EXPORT_NOT_FOUND");
    return row;
}

export async function getChurchExport(context: ChurchContext, id: string): Promise<ChurchExport> {
    authorizeExport(context);
    const { fileKey: _fileKey, ...row } = await findExport(context, id);
    return toChurchExport(row);
}

/** The encrypted file, for any of the Church's administrators while it is available; every download is audited. */
export async function downloadChurchExport(context: ChurchContext, id: string) {
    authorizeExport(context);
    const row = await findExport(context, id);
    if (isExpired(row)) throw new ApiError(410, "CHURCH_EXPORT_EXPIRED", "The file was available for 7 days and is gone");
    if (row.status !== "ready" || !row.fileKey || !row.readyAt) {
        throw ApiError.conflict("The export has no file to download", "CHURCH_EXPORT_NOT_READY");
    }
    const file = await getFile(row.fileKey);
    if (!file) throw ApiError.notFound("The file is missing from storage", "CHURCH_EXPORT_NOT_FOUND");
    const { church, actor } = context;
    await audit({
        action: "church.export.downloaded",
        userId: actor.userId,
        entity: "churchExport",
        entityId: id,
        churchId: church.id,
    });
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: church.timeZone }).format(row.readyAt);
    return { ...file, contentType: "application/octet-stream", fileName: `${church.slug}-${date}.advenia` };
}

// ── Background job ───────────────────────────────────────────────────────────

/**
 * Builds the file of a requested export: the whole Church at one instant, encrypted as it is read and streamed to
 * storage. It ends ready, its requester told, or failed, with nothing kept; the key is cleared either way. Run again
 * for the same export (the process died midway) it starts over, under the same file.
 */
export async function runChurchExport({ exportId }: { exportId: string }): Promise<void> {
    const [row] = await db.churchExport.updateManyAndReturn({
        where: { id: exportId, status: { in: [...IN_PROGRESS] } },
        data: { status: "generating" },
        select: { churchId: true, requestedById: true, sealedKey: true },
    });
    if (!row) return;
    const fileKey = fileKeyOf(exportId);
    try {
        const { size } = await storeChurch(row.churchId, row.sealedKey, fileKey);
        const readyAt = new Date();
        const expiresAt = new Date(readyAt.getTime() + AVAILABLE_DAYS * DAY_MS);
        await db.$transaction(async (tx) => {
            const { count } = await tx.churchExport.updateMany({
                where: { id: exportId, status: "generating" },
                data: { status: "ready", fileKey, size, readyAt, expiresAt, sealedKey: null },
            });
            if (!count) return;
            await recordChurchExportReadyNotice(tx, { churchId: row.churchId, userId: row.requestedById, exportId, expiresAt });
        });
    } catch (error) {
        (await getLogger()).error({ err: error, exportId, churchId: row.churchId }, "church export failed");
        const { count } = await db.churchExport.updateMany({
            where: { id: exportId, status: "generating" },
            data: { status: "failed", failureCode: "CHURCH_EXPORT_FAILED", sealedKey: null },
        });
        if (count) await deleteFile(fileKey);
    }
}

/**
 * Stores the Church's encrypted file. The database gives one instant of the Church, but not the photos, kept in storage:
 * when someone changes theirs while the file is written, it starts over from a new instant.
 */
async function storeChurch(churchId: string, sealedKey: string | null, fileKey: string) {
    if (!sealedKey) throw new Error("The export's key is gone");
    const key = unsealKey(sealedKey);
    const deadline = performance.now() + EXPORT_TIMEOUT_MS;
    for (let snapshot = 1; ; snapshot++) {
        try {
            return await storeSnapshot(churchId, key, fileKey, Math.ceil(deadline - performance.now()));
        } catch (error) {
            const again = error instanceof ExportSourceChangedError && snapshot < MAX_SNAPSHOTS && performance.now() < deadline;
            if (!again) throw error;
            (await getLogger()).warn({ churchId, snapshot }, "church export starts over: a photo changed meanwhile");
        }
    }
}

/** Reads the Church in one read-only snapshot, which holds no one back, and streams its encrypted file to storage. */
function storeSnapshot(churchId: string, key: ReturnType<typeof unsealKey>, fileKey: string, timeout: number) {
    return db.$transaction(
        async (tx) => {
            await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            const church = await tx.church.findFirst({ where: { id: churchId, ...notDeleted }, select: { id: true, name: true } });
            if (!church) throw new Error("The Church was deleted");
            const content = writeChurchExport({
                key,
                adveniaVersion: version,
                exportedAt: new Date().toISOString(),
                sourceChurch: church,
                parts: await churchParts(tx, churchId),
            });
            return uploadStream({
                key: fileKey,
                // The web stream type of node:stream/web and the global one are the same object at runtime
                body: Readable.toWeb(Readable.from(content)) as ReadableStream<Uint8Array>,
                contentType: "application/octet-stream",
                maxBytes: Infinity,
            });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout, maxWait: 60_000 },
    );
}

// ── Maintenance ──────────────────────────────────────────────────────────────

/**
 * Ends what time has ended: erases the files past their seven days, and fails the exports whose job died on every
 * attempt, so that neither their key nor the block on a new one outlives it. Returns how many it ended.
 */
export async function endChurchExports(): Promise<number> {
    const now = Date.now();
    const abandoned = await db.churchExport.updateManyAndReturn({
        where: { status: { in: [...IN_PROGRESS] }, updatedAt: { lt: new Date(now - ABANDONED_MS) } },
        data: { status: "failed", failureCode: "CHURCH_EXPORT_FAILED", sealedKey: null },
        select: { id: true },
    });
    await eraseFiles(abandoned.map(({ id }) => id));

    const outdated = await db.churchExport.findMany({
        where: { status: "ready", expiresAt: { lte: new Date(now) } },
        select: { id: true },
        orderBy: { expiresAt: "asc" },
        take: MAX_ERASED,
    });
    // Marked only once its file is gone: one the storage didn't erase is tried again by the next run
    const erased = await eraseFiles(outdated.map(({ id }) => id));
    await db.churchExport.updateMany({ where: { id: { in: erased }, status: "ready" }, data: { status: "expired", fileKey: null } });
    return abandoned.length + erased.length;
}

/** Erases these exports' files and returns those whose file is gone; a failure is logged and stops no other. */
async function eraseFiles(exportIds: string[]): Promise<string[]> {
    const erased: string[] = [];
    for (const exportId of exportIds) {
        try {
            await deleteFile(fileKeyOf(exportId));
            erased.push(exportId);
        } catch (error) {
            (await getLogger()).warn({ err: error, exportId }, "failed to erase a church export's file");
        }
    }
    return erased;
}
