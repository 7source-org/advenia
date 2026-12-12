import { ApiError } from "@/lib/api/errors";
import type * as storage from "@/lib/storage";

// An in-memory stand-in for `@/lib/storage` (the S3 bucket), for service tests that store files:
//   vi.mock("@/lib/storage", () => import("@test/helpers/memory-storage"));
// `storedFiles` shows what the bucket holds; the database setup doesn't empty it, so tests look up their own keys.

const MAX_BYTES = 10 * 1024 * 1024;

export const storedFiles = new Map<string, { body: Uint8Array<ArrayBuffer>; contentType: string }>();

/** When each file was stored (a test may move it back, to make it old). */
export const storedAt = new Map<string, Date>();

export const maxFileSizeBytes: typeof storage.maxFileSizeBytes = () => MAX_BYTES;

export const tooLarge: typeof storage.tooLarge = () => ApiError.tooLarge();

export const uploadFile: typeof storage.uploadFile = async ({ key, body, contentType }) => {
    storedFiles.set(key, { body: new Uint8Array(body), contentType });
    storedAt.set(key, new Date());
    return { key };
};

export const uploadStream: typeof storage.uploadStream = async ({ key, body, contentType, maxBytes = MAX_BYTES }) => {
    const bytes = new Uint8Array(await new Response(body).arrayBuffer());
    if (bytes.byteLength > maxBytes) throw tooLarge(maxBytes);
    storedFiles.set(key, { body: bytes, contentType });
    storedAt.set(key, new Date());
    return { size: bytes.byteLength };
};

export const getFile: typeof storage.getFile = async (key) => {
    const file = storedFiles.get(key);
    if (!file) return null;
    return { body: new Response(file.body).body!, contentType: file.contentType, size: file.body.byteLength };
};

export const fileExists: typeof storage.fileExists = async (key) => storedFiles.has(key);

export const deleteFile: typeof storage.deleteFile = async (key) => {
    storedFiles.delete(key);
    storedAt.delete(key);
};

export const listFiles: typeof storage.listFiles = async (prefix, { before, limit }) =>
    [...storedAt]
        .filter(([key, at]) => key.startsWith(prefix) && at < before)
        .slice(0, limit)
        .map(([key, lastModified]) => ({ key, lastModified }));

export const checkStorage: typeof storage.checkStorage = async () => {};
