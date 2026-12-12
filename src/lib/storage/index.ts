import {
    DeleteObjectCommand,
    GetObjectCommand,
    HeadBucketCommand,
    HeadObjectCommand,
    NoSuchKey,
    NotFound,
    PutObjectCommand,
    S3Client,
    paginateListObjectsV2,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { Readable, Transform } from "node:stream";
import { ApiError } from "@/lib/api/errors";
import { env } from "@/lib/env";

// Speaks only the S3 protocol: SeaweedFS, MinIO and AWS work without code changes.
// The bucket is PRIVATE and only the application reaches it: every upload and download passes through
// the app, which authorizes it. Never hand out signed URLs or make the bucket public.
const globalForStorage = globalThis as unknown as { s3?: S3Client };

function getClient() {
    globalForStorage.s3 ??= new S3Client({
        endpoint: env.STORAGE_S3_ENDPOINT,
        region: env.STORAGE_S3_REGION,
        forcePathStyle: env.STORAGE_S3_FORCE_PATH_STYLE,
        credentials: {
            accessKeyId: env.STORAGE_S3_ACCESS_KEY_ID,
            secretAccessKey: env.STORAGE_S3_SECRET_ACCESS_KEY,
        },
        // Automatic checksums (SDK v3 default) are not supported by every S3-compatible store
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
    });
    return globalForStorage.s3;
}

/** Largest file accepted (STORAGE_MAX_FILE_SIZE_MB). */
export const maxFileSizeBytes = () => env.STORAGE_MAX_FILE_SIZE_MB * 1024 * 1024;

export const tooLarge = (maxBytes: number) => ApiError.tooLarge(`File exceeds the ${Math.floor(maxBytes / 1024 / 1024)} MB limit`);

export type UploadInput = {
    /** Object path in the bucket, e.g. `documents/<id>/contract.pdf` */
    key: string;
    body: Uint8Array | Buffer;
    contentType: string;
};

/** Stores a small file already in memory (e.g. an avatar). For request bodies, use `uploadStream`. */
export async function uploadFile({ key, body, contentType }: UploadInput) {
    if (body.byteLength > maxFileSizeBytes()) throw tooLarge(maxFileSizeBytes());
    await getClient().send(new PutObjectCommand({ Bucket: env.STORAGE_S3_BUCKET, Key: key, Body: body, ContentType: contentType }));
    return { key };
}

/**
 * Streams a request body to storage without holding the whole file in memory (multipart upload of 5 MB parts).
 * Counts the bytes as they arrive and aborts past STORAGE_MAX_FILE_SIZE_MB — `Content-Length` can't be trusted.
 * `maxBytes` sets another limit (a Church import's file, files the app itself writes). Returns the stored size.
 */
export async function uploadStream({
    key,
    body,
    contentType,
    maxBytes: max = maxFileSizeBytes(),
}: {
    key: string;
    body: ReadableStream<Uint8Array>;
    contentType: string;
    maxBytes?: number;
}) {
    let size = 0;
    const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
            size += chunk.length;
            callback(size > max ? tooLarge(max) : null, chunk);
        },
    });
    const incoming = Readable.fromWeb(body as import("node:stream/web").ReadableStream);
    // An error in the request body (client disconnected) must abort the upload too
    incoming.on("error", (error) => counter.destroy(error));
    const source = incoming.pipe(counter);

    const upload = new Upload({
        client: getClient(),
        params: { Bucket: env.STORAGE_S3_BUCKET, Key: key, Body: source, ContentType: contentType },
        leavePartsOnError: false,
    });
    try {
        await upload.done();
    } catch (error) {
        // The limit was crossed mid-stream: surface the 413 instead of the SDK's abort error
        if (size > max) throw tooLarge(max);
        throw error;
    }
    return { size };
}

/**
 * Reads a file to stream it to the client through the application (the only way out of the private bucket).
 * Returns null when it doesn't exist.
 */
export async function getFile(key: string) {
    try {
        const object = await getClient().send(new GetObjectCommand({ Bucket: env.STORAGE_S3_BUCKET, Key: key }));
        if (!object.Body) return null;
        return {
            body: object.Body.transformToWebStream(),
            contentType: object.ContentType ?? "application/octet-stream",
            size: object.ContentLength,
        };
    } catch (error) {
        if (error instanceof NoSuchKey) return null;
        throw error;
    }
}

/** Whether a file is there, without reading it. */
export async function fileExists(key: string): Promise<boolean> {
    try {
        await getClient().send(new HeadObjectCommand({ Bucket: env.STORAGE_S3_BUCKET, Key: key }));
        return true;
    } catch (error) {
        if (error instanceof NotFound) return false;
        throw error;
    }
}

export async function deleteFile(key: string) {
    await getClient().send(new DeleteObjectCommand({ Bucket: env.STORAGE_S3_BUCKET, Key: key }));
}

/** A stored file as a listing shows it. */
export type StoredFile = { key: string; lastModified: Date };

/**
 * The files whose key starts with `prefix`, stored before `before`, at most `limit` of them (maintenance cleanups,
 * which run again the next day for the rest).
 */
export async function listFiles(prefix: string, { before, limit }: { before: Date; limit: number }): Promise<StoredFile[]> {
    const files: StoredFile[] = [];
    for await (const page of paginateListObjectsV2({ client: getClient() }, { Bucket: env.STORAGE_S3_BUCKET, Prefix: prefix })) {
        for (const { Key, LastModified } of page.Contents ?? []) {
            if (Key && LastModified && LastModified < before) files.push({ key: Key, lastModified: LastModified });
            if (files.length >= limit) return files;
        }
    }
    return files;
}

/** Used by the readiness healthcheck. */
export async function checkStorage() {
    await getClient().send(new HeadBucketCommand({ Bucket: env.STORAGE_S3_BUCKET }));
}
