// Tokens that prove an id without storing anything: the id and an HMAC of it, under a key of their own per purpose, so
// a token made for one purpose never passes for another.
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/** Signs and checks ids for one purpose (e.g. `advenia:response-link:v1`). */
export function signedIds(purpose: string) {
    const key = () => createHmac("sha256", env.BETTER_AUTH_SECRET).update(purpose).digest();
    const signatureOf = (id: string) => createHmac("sha256", key()).update(id).digest();
    return {
        /** The token proving this id. */
        tokenOf: (id: string) => `${id}.${signatureOf(id).toString("base64url")}`,
        /** The id a token proves, or null for an unknown, altered or malformed token. */
        idOf(token: string): string | null {
            const [id, signature, extra] = token.split(".");
            if (!id || !signature || extra !== undefined || token.length > 200) return null;
            const received = Buffer.from(signature, "base64url");
            const expected = signatureOf(id);
            return received.length === expected.length && timingSafeEqual(received, expected) ? id : null;
        },
    };
}
