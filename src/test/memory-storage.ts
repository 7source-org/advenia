import type * as storage from "@/lib/storage";

// An in-memory stand-in for `@/lib/storage` (the S3 bucket), for service tests that store files:
//   vi.mock("@/lib/storage", () => import("@/test/memory-storage"));
// `storedFiles` shows what the bucket holds; the database setup doesn't empty it, so tests look up their own keys.

const MAX_BYTES = 10 * 1024 * 1024;

export const storedFiles = new Map<string, { body: Uint8Array<ArrayBuffer>; contentType: string }>();

export const maxFileSizeBytes: typeof storage.maxFileSizeBytes = () => MAX_BYTES;

export const uploadFile: typeof storage.uploadFile = async ({ key, body, contentType }) => {
    storedFiles.set(key, { body: new Uint8Array(body), contentType });
    return { key };
};

export const uploadStream: typeof storage.uploadStream = async ({ key, body, contentType }) => {
    const bytes = new Uint8Array(await new Response(body).arrayBuffer());
    storedFiles.set(key, { body: bytes, contentType });
    return { size: bytes.byteLength };
};

export const getFile: typeof storage.getFile = async (key) => {
    const file = storedFiles.get(key);
    if (!file) return null;
    return { body: new Response(file.body).body!, contentType: file.contentType, size: file.body.byteLength };
};

export const deleteFile: typeof storage.deleteFile = async (key) => {
    storedFiles.delete(key);
};

export const checkStorage: typeof storage.checkStorage = async () => {};
