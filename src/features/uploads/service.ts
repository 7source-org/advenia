import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorizeInSession } from "@/lib/auth/authorize";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit";
import { deleteFile, getFile, maxFileSizeBytes, tooLarge, uploadStream } from "@/lib/storage";
import type { Upload, UploadPurpose } from "./schemas";

// Uploads through the application: the bucket is private, the app authorizes and streams every file in
// and out. Uploads belong to their creator until an app feature claims them for one of its entities.

const UNCLAIMED_TTL_HOURS = 24;

const select = { id: true, fileName: true, contentType: true, size: true, createdAt: true, claimedAt: true } satisfies Prisma.UploadSelect;

async function findOwn(actor: Actor, id: string) {
    const row = await db.upload.findFirst({ where: { id, userId: actor.userId }, select: { ...select, key: true } });
    if (!row) throw ApiError.notFound("Upload not found", "UPLOAD_NOT_FOUND");
    return row;
}

type UploadInput = {
    purpose?: UploadPurpose;
    fileName: string;
    contentType: string;
    /** Declared size (Content-Length) — rejects oversized files before reading them; the real size is counted */
    declaredSize: number | null;
    body: ReadableStream<Uint8Array> | null;
    /** Aborted when the sender goes away: nothing of the file is kept */
    signal?: AbortSignal;
};

/** The largest file the actor may send for this purpose. A Church export to import is the Instance administrator's, by session only. */
function maxBytesFor(actor: Actor, purpose: UploadPurpose | undefined) {
    if (purpose !== "churchImport") return maxFileSizeBytes();
    authorizeInSession(actor, "churches:manage");
    return env.CHURCH_IMPORT_MAX_FILE_SIZE_MB * 1024 * 1024;
}

/** Streams the file to storage (never whole in memory) and records it. */
export async function createUpload(
    actor: Actor,
    { purpose, fileName, contentType, declaredSize, body, signal }: UploadInput,
): Promise<Upload> {
    const maxBytes = maxBytesFor(actor, purpose);
    if (!body || declaredSize === 0) throw ApiError.badRequest("Send the file as the request body", "FILE_REQUIRED");
    if (declaredSize !== null && declaredSize > maxBytes) throw tooLarge(maxBytes);
    await consumeRateLimit(`upload:${actor.userId}`, { points: 60, duration: 60 * 60 });

    const key = `uploads/${actor.userId}/${randomUUID()}`;
    const cancelled = () => ApiError.badRequest("The upload was cancelled", "UPLOAD_CANCELLED");
    const { size } = await uploadStream({ key, body, contentType, maxBytes }).catch((error) => {
        throw signal?.aborted ? cancelled() : error;
    });
    if (signal?.aborted) {
        await deleteFile(key);
        throw cancelled();
    }
    if (size === 0) {
        await deleteFile(key);
        throw ApiError.badRequest("Send the file as the request body", "FILE_REQUIRED");
    }
    const upload = await db.upload.create({ data: { key, fileName, contentType, size, userId: actor.userId }, select });
    await audit({ action: "upload.create", userId: actor.userId, entity: "upload", entityId: upload.id, metadata: { size } });
    return upload;
}

export async function getUpload(actor: Actor, id: string): Promise<Upload> {
    const { key: _key, ...upload } = await findOwn(actor, id);
    return upload;
}

/** The file, to stream to the client. Apps serving files of their entities use `getFile` after their own check. */
export async function downloadUpload(actor: Actor, id: string) {
    const upload = await findOwn(actor, id);
    const file = await getFile(upload.key);
    if (!file) throw ApiError.notFound("The file is missing from storage", "UPLOAD_NOT_FOUND");
    return { ...file, fileName: upload.fileName };
}

export async function deleteUpload(actor: Actor, id: string) {
    const upload = await findOwn(actor, id);
    await db.upload.delete({ where: { id } });
    await deleteFile(upload.key);
    await audit({ action: "upload.delete", userId: actor.userId, entity: "upload", entityId: id });
}

/**
 * For app features: attaches an upload of the actor to one of their entities (e.g. a document), so the maintenance
 * job keeps it. Returns the storage `key` to save in the entity. Pass `tx` to claim inside a transaction.
 */
export async function claimUpload(actor: Actor, id: string, tx: Prisma.TransactionClient = db) {
    const { count } = await tx.upload.updateMany({ where: { id, userId: actor.userId, claimedAt: null }, data: { claimedAt: new Date() } });
    if (!count) throw ApiError.badRequest("Upload not found or already used", "UPLOAD_NOT_CLAIMABLE");
    return (await tx.upload.findUniqueOrThrow({ where: { id }, select: { key: true } })).key;
}

/**
 * For app features that check an upload before claiming it (its size, its content): an unclaimed upload of the actor.
 * Read its file with `getFile(key)`.
 */
export async function findClaimableUpload(actor: Actor, id: string) {
    const upload = await db.upload.findFirst({ where: { id, userId: actor.userId, claimedAt: null }, select: { key: true, size: true } });
    if (!upload) throw ApiError.badRequest("Upload not found or already used", "UPLOAD_NOT_CLAIMABLE");
    return upload;
}

/**
 * For app features that copied a claimed upload's file elsewhere (under a key of their own entity): erases the upload
 * and its file. A storage failure is only logged: the file is orphaned, never served.
 */
export async function discardUpload(id: string) {
    const upload = await db.upload.findUnique({ where: { id }, select: { key: true } });
    if (!upload) return;
    await db.upload.delete({ where: { id } });
    await deleteFile(upload.key).catch(async (error) =>
        (await getLogger()).warn({ err: error, key: upload.key }, "failed to delete a used upload"),
    );
}

/**
 * For app features that are done with a claimed upload whose file must not linger (a Church export): erases its file and
 * then the upload. A storage failure is thrown, so the feature keeps it to try again.
 */
export async function eraseUpload({ id, key }: { id: string; key: string }) {
    await deleteFile(key);
    await db.upload.deleteMany({ where: { id } });
}

/** Maintenance: uploads never claimed, older than a day — with their files. */
export async function deleteStaleUploads() {
    const before = new Date(Date.now() - UNCLAIMED_TTL_HOURS * 60 * 60 * 1000);
    const stale = await db.upload.findMany({
        where: { claimedAt: null, createdAt: { lt: before } },
        select: { id: true, key: true },
        take: 1000,
    });
    for (const upload of stale) {
        await deleteFile(upload.key).catch(async (error) =>
            (await getLogger()).warn({ err: error, key: upload.key }, "failed to delete stale upload"),
        );
    }
    await db.upload.deleteMany({ where: { id: { in: stale.map((upload) => upload.id) } } });
    return stale.length;
}
