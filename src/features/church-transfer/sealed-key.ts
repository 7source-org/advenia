import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";
import type { ExportKey } from "@/lib/church-export-format";
import { env } from "@/lib/env";

// A file's key while its background job waits and works. The password itself is never kept: the key derived from it
// stays on the job's row, encrypted under a key of this purpose alone, and is cleared when the job ends.

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

const sealingKey = () => Buffer.from(hkdfSync("sha256", env.BETTER_AUTH_SECRET, "", "advenia church transfer sealed key", 32));

const bytes = z.base64().transform((value) => Buffer.from(value, "base64"));
const keySchema = z.object({ secret: bytes, salt: bytes, N: z.number(), r: z.number(), p: z.number() });

export function sealKey({ secret, salt, ...parameters }: ExportKey): string {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", sealingKey(), nonce, { authTagLength: TAG_BYTES });
    const plain = JSON.stringify({ secret: secret.toString("base64"), salt: salt.toString("base64"), ...parameters });
    const sealed = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString("base64");
}

export function unsealKey(value: string): ExportKey {
    const sealed = Buffer.from(value, "base64");
    const decipher = createDecipheriv("aes-256-gcm", sealingKey(), sealed.subarray(0, NONCE_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAuthTag(sealed.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
    const plain = Buffer.concat([decipher.update(sealed.subarray(NONCE_BYTES + TAG_BYTES)), decipher.final()]);
    return keySchema.parse(JSON.parse(plain.toString()));
}
