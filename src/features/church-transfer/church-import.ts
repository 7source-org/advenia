import { Readable } from "node:stream";
import { Prisma } from "@prisma/client";
import { isSlugInUse } from "@/features/churches/service";
import { isReservedSlug, isValidSlug } from "@/features/churches/slug";
import { discardPhotoFiles } from "@/features/persons/service";
import { claimUpload, eraseUpload, findClaimableUpload } from "@/features/uploads/service";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorizeInSession } from "@/lib/auth/authorize";
import { can, toRole } from "@/lib/auth/permissions";
import { ChurchExportFormatError, type ExportKey, type OpenedChurchExport, openChurchExport } from "@/lib/church-export-format";
import { db, isUniqueViolation } from "@/lib/db";
import { queueEmail, recipientLocale } from "@/lib/email";
import { env } from "@/lib/env";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { getLogger } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getFile } from "@/lib/storage";
import { ABANDONED_MS, MAX_ERASED, eraseEach } from "./maintenance";
import { UnusableExportError, checkChurch, exportedSlug, storePhotos, writeChurch } from "./restore";
import {
    type ChurchImport,
    type ChurchImportFailure,
    type ListChurchImportsQuery,
    type StartChurchImportInput,
    churchImportSchema,
} from "./schemas";
import { sealKey, unsealKey } from "./sealed-key";

// Bringing a Church from another Instance (ADR 0009): started by the Instance administrator from its export, done whole
// or not at all by a background job. Called by the UI and by /api/v1/church-imports.

/** Every start counts, whatever comes of it: each is a guess at a file's password. */
const START_LIMIT = { points: 5, duration: 60 * 60 };
/** Longest the one transaction that writes the Church may take. */
const WRITE_TIMEOUT_MS = 30 * 60 * 1000;
/** How long a failed import is among the current ones. */
const FAILED_CURRENT_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CURRENT = 20;
const IN_PROGRESS = ["queued", "checking", "importing"] as const;

const importSelect = {
    id: true,
    status: true,
    failureCode: true,
    sourceChurchName: true,
    slug: true,
    churchId: true,
    createdAt: true,
    finishedAt: true,
} satisfies Prisma.ChurchImportSelect;

const toChurchImport = (row: Prisma.ChurchImportGetPayload<{ select: typeof importSelect }>): ChurchImport => ({
    ...row,
    failureCode: churchImportSchema.shape.failureCode.parse(row.failureCode),
});

/** The Instance administrator only, from a signed-in session: a leaked API key never brings people into the Instance. */
const authorizeImport = (actor: Actor) => authorizeInSession(actor, "churches:manage");

const corrupted = () => ApiError.badRequest("The file is damaged or incomplete", "CHURCH_IMPORT_CORRUPTED");

/** What can be told about a file that doesn't open, without its key or with it. */
function openingRefusal(error: unknown) {
    if (error instanceof UnusableExportError) return corrupted();
    if (!(error instanceof ChurchExportFormatError)) return error;
    switch (error.code) {
        case "NOT_AN_EXPORT":
            return ApiError.badRequest("The file is not a Church export", "CHURCH_IMPORT_NOT_AN_EXPORT");
        case "FORMAT_TOO_NEW":
            return ApiError.badRequest("A newer Advenia made this file: update this Instance first", "CHURCH_IMPORT_FORMAT_TOO_NEW");
        case "WRONG_PASSWORD":
            return ApiError.badRequest("The password doesn't open this file", "CHURCH_IMPORT_WRONG_PASSWORD");
        default:
            return corrupted();
    }
}

/** Opens a stored export and hands it to `read`, letting go of the file however that ends. */
async function withExport<T>(
    fileKey: string,
    unlock: { password: string } | { key: ExportKey },
    read: (opened: OpenedChurchExport) => Promise<T>,
): Promise<T> {
    const file = await getFile(fileKey);
    if (!file) throw new Error("The export is missing from storage");
    const body = Readable.fromWeb(file.body as import("node:stream/web").ReadableStream) as AsyncIterable<Uint8Array>;
    const opened = await openChurchExport(body, unlock);
    try {
        return await read(opened);
    } finally {
        await opened.close();
    }
}

/**
 * Starts importing an uploaded export: its password, format and address are checked here, the rest by the job. A
 * refusal leaves the upload as it was, to be sent again with another password or address. The password becomes the
 * file's key here and is forgotten; the job finds that key sealed on the row.
 */
export async function startChurchImport(actor: Actor, { uploadId, password, slug }: StartChurchImportInput): Promise<ChurchImport> {
    authorizeImport(actor);
    await consumeRateLimit(`church-import:${actor.userId}`, START_LIMIT);
    const { key: fileKey } = await findClaimableUpload(actor, uploadId);
    const { key, sourceChurch, exported } = await withExport(fileKey, { password }, async (opened) => ({
        key: opened.key,
        sourceChurch: opened.manifest.sourceChurch,
        exported: await exportedSlug(opened.parts()),
    })).catch((error: unknown) => {
        throw openingRefusal(error);
    });

    const wanted = slug ?? exported;
    // The unique index decides in the end, when the job writes the Church
    if (!isValidSlug(wanted) || isReservedSlug(wanted) || (await isSlugInUse(wanted))) {
        throw ApiError.conflict("Another Church or the app itself has this address: send another `slug`", "CHURCH_IMPORT_SLUG_TAKEN", {
            slug: wanted,
            sourceChurchName: sourceChurch.name,
        });
    }
    return db.$transaction(async (tx) => {
        await claimUpload(actor, uploadId, tx);
        const row = await tx.churchImport.create({
            data: { userId: actor.userId, uploadId, fileKey, slug: wanted, sourceChurchName: sourceChurch.name, sealedKey: sealKey(key) },
            select: importSelect,
        });
        await enqueue("church-transfer.import", { importId: row.id }, transactionJobOptions(tx));
        return toChurchImport(row);
    });
}

/** Every import into this Instance, newest first. */
export async function listChurchImports(actor: Actor, query: ListChurchImportsQuery): Promise<Paginated<ChurchImport>> {
    authorizeImport(actor);
    const [rows, total] = await Promise.all([
        db.churchImport.findMany({
            select: importSelect,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            ...toPrismaPage(query),
        }),
        db.churchImport.count(),
    ]);
    return { data: rows.map(toChurchImport), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

/** The imports worth following: those in progress first, then those that failed lately. One that is done is a Church in the list. */
export async function currentChurchImports(actor: Actor): Promise<ChurchImport[]> {
    authorizeImport(actor);
    const rows = await db.churchImport.findMany({
        where: {
            OR: [{ status: { in: [...IN_PROGRESS] } }, { status: "failed", finishedAt: { gt: new Date(Date.now() - FAILED_CURRENT_MS) } }],
        },
        select: importSelect,
        // The states are declared in the order an import goes through them, `failed` last
        orderBy: [{ status: "asc" }, { createdAt: "desc" }, { id: "desc" }],
        take: MAX_CURRENT,
    });
    return rows.map(toChurchImport);
}

export async function getChurchImport(actor: Actor, id: string): Promise<ChurchImport> {
    authorizeImport(actor);
    const row = await db.churchImport.findUnique({ where: { id }, select: importSelect });
    if (!row) throw ApiError.notFound("Church import not found", "CHURCH_IMPORT_NOT_FOUND");
    return toChurchImport(row);
}

// ── Background job ───────────────────────────────────────────────────────────

/** Another Church took the address while this one was on its way. */
class SlugTakenError extends Error {}
/** Another run of the same import, or the maintenance job, has it now: this run stops and changes nothing. */
class ImportTakenOverError extends Error {}

type RunningImport = { id: string; userId: string; slug: string; fileKey: string; key: ExportKey };

/**
 * Imports a Church: reads the whole file first, then writes the Church in one transaction, deactivated, its photos
 * stored just before. It ends done or failed, with nothing kept; its starter is told either way, the key cleared and
 * the file erased. Run again for the same import (the process died midway) it starts over.
 */
export async function runChurchImport({ importId }: { importId: string }): Promise<void> {
    const [row] = await db.churchImport.updateManyAndReturn({
        where: { id: importId, status: { in: [...IN_PROGRESS] } },
        data: { status: "checking" },
        select: { id: true, userId: true, slug: true, fileKey: true, sealedKey: true },
    });
    if (!row) return;
    const photoKeys: string[] = [];
    try {
        if (!row.fileKey || !row.sealedKey) throw new Error("The import's file or key is gone");
        const { sealedKey, fileKey, ...running } = row;
        await importChurch({ ...running, fileKey, key: unsealKey(sealedKey) }, (key) => photoKeys.push(key));
    } catch (error) {
        if (error instanceof ImportTakenOverError) return discardPhotoFiles(photoKeys);
        const failure = await failureOf(error, row.slug);
        (await getLogger()).error({ importId, failure, cause: causeOf(error) }, "church import failed");
        // Ended already: its photos may be in use after all, so the daily cleanup of orphans decides about them
        if (await failImport(importId, failure)) await discardPhotoFiles(photoKeys);
    }
    await eraseImportedFiles({ id: importId });
}

async function failureOf(error: unknown, slug: string): Promise<ChurchImportFailure> {
    // Taken between the check and the write: the unique index refused it, as it refuses any other repeated row
    if (error instanceof SlugTakenError || (isUniqueViolation(error) && (await isSlugInUse(slug)))) return "CHURCH_IMPORT_SLUG_TAKEN";
    return error instanceof UnusableExportError || error instanceof ChurchExportFormatError
        ? "CHURCH_IMPORT_CORRUPTED"
        : "CHURCH_IMPORT_FAILED";
}

/** What went wrong, for the log: a database error's message may quote the row it refused, so only its kind is told. */
function causeOf(error: unknown) {
    if (error instanceof UnusableExportError || error instanceof ChurchExportFormatError) return error.message;
    if (!(error instanceof Error)) return "unknown";
    return "code" in error ? `${error.name} ${String(error.code)}` : error.name;
}

async function importChurch({ id, userId, slug, fileKey, key }: RunningImport, onPhotoStored: (key: string) => void) {
    const { ids, churchId, manifest } = await withExport(fileKey, { key }, async ({ manifest, parts }) => ({
        manifest,
        ...(await checkChurch(parts(), manifest.sourceChurch.id)),
    }));
    const { count } = await db.churchImport.updateMany({ where: { id, status: "checking" }, data: { status: "importing" } });
    if (!count) throw new ImportTakenOverError();
    const photoKeys = await withExport(fileKey, { key }, ({ parts }) => storePhotos(parts(), ids, onPhotoStored));

    await withExport(fileKey, { key }, ({ parts }) =>
        db.$transaction(
            async (tx) => {
                if (await isSlugInUse(slug, tx)) throw new SlugTakenError();
                await writeChurch(tx, parts(), { ids, photoKeys, slug, importedAt: new Date() });
                const { count: ended } = await tx.churchImport.updateMany({
                    where: { id, status: "importing" },
                    data: { status: "done", churchId, sealedKey: null, finishedAt: new Date() },
                });
                if (!ended) throw new ImportTakenOverError();
                const { formatVersion, sourceChurch, counts } = manifest;
                await audit(
                    {
                        action: "church.imported",
                        userId,
                        entity: "church",
                        entityId: churchId,
                        metadata: { importId: id, sourceChurchId: sourceChurch.id, formatVersion, counts },
                    },
                    tx,
                );
                await tellStarter(tx, { userId, sourceChurchName: sourceChurch.name, slug, failure: null });
            },
            { timeout: WRITE_TIMEOUT_MS, maxWait: 60_000 },
        ),
    );
}

/** Ends an import in progress as failed and tells its starter; false when it had ended already. */
async function failImport(importId: string, failure: ChurchImportFailure) {
    return db.$transaction(async (tx) => {
        const [row] = await tx.churchImport.updateManyAndReturn({
            where: { id: importId, status: { in: [...IN_PROGRESS] } },
            data: { status: "failed", failureCode: failure, sealedKey: null, finishedAt: new Date() },
            select: { userId: true, sourceChurchName: true, slug: true },
        });
        if (row) await tellStarter(tx, { ...row, failure });
        return row !== undefined;
    });
}

/** How an import ended: `failure` is null when the Church is here. */
type EndedImport = { userId: string; sourceChurchName: string; slug: string; failure: ChurchImportFailure | null };

/** Tells by e-mail who started an import that it ended, while they still operate the Instance. */
async function tellStarter(tx: Prisma.TransactionClient, { userId, sourceChurchName, slug, failure }: EndedImport) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, role: true, locale: true, banned: true } });
    if (!user || user.banned || !can({ role: toRole(user.role) }, "churches:manage")) return;
    const to = { to: user.email, locale: recipientLocale(user) };
    const church = sourceChurchName;
    await queueEmail(
        failure
            ? { ...to, template: "church-import-failed", props: { church, failure, url: `${env.NEXT_PUBLIC_APP_URL}/churches` } }
            : { ...to, template: "church-imported", props: { church, url: `${env.NEXT_PUBLIC_APP_URL}/${slug}` } },
        tx,
    );
}

// ── Maintenance ──────────────────────────────────────────────────────────────

/** Erases the files of the imports that ended; one the storage didn't erase is tried again by the maintenance job. */
async function eraseImportedFiles(where: Prisma.ChurchImportWhereInput) {
    const ended = await db.churchImport.findMany({
        where: { ...where, status: { in: ["done", "failed"] }, fileKey: { not: null } },
        select: { id: true, uploadId: true, fileKey: true },
        orderBy: { createdAt: "asc" },
        take: MAX_ERASED,
    });
    const erased = await eraseEach(ended, ({ uploadId, fileKey }) => eraseUpload({ id: uploadId!, key: fileKey! }), "churchImport");
    await db.churchImport.updateMany({ where: { id: { in: erased } }, data: { uploadId: null, fileKey: null } });
    return erased.length;
}

/**
 * Ends what time has ended: fails the imports whose job died on every attempt, so that neither their key nor their
 * file outlives them, and erases the files left by a storage failure. Returns how many files went.
 */
export async function endChurchImports(): Promise<number> {
    const abandoned = await db.churchImport.findMany({
        where: { status: { in: [...IN_PROGRESS] }, updatedAt: { lt: new Date(Date.now() - ABANDONED_MS) } },
        select: { id: true },
    });
    // One transaction each: an import that can't be ended, or its e-mail, keeps no other from ending. They are a handful
    for (const { id } of abandoned) await failImport(id, "CHURCH_IMPORT_FAILED");
    return eraseImportedFiles({});
}
