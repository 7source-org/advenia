// Response link tokens: the link's id and an HMAC of it, so the token itself is never stored.
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

const key = () => createHmac("sha256", env.BETTER_AUTH_SECRET).update("advenia:response-link:v1").digest();
const signatureOf = (id: string) => createHmac("sha256", key()).update(id).digest();

/** The token of a Response link, as its URL carries it. */
export const responseLinkToken = (id: string) => `${id}.${signatureOf(id).toString("base64url")}`;

/** The page a Response link opens. */
export const responseLinkUrl = (id: string) => `${env.NEXT_PUBLIC_APP_URL}/respond/${responseLinkToken(id)}`;

/** The Response link id a token proves, or null for an unknown, altered or malformed token. */
export function responseLinkIdOf(token: string): string | null {
    const [id, signature, extra] = token.split(".");
    if (!id || !signature || extra !== undefined || token.length > 200) return null;
    const received = Buffer.from(signature, "base64url");
    const expected = signatureOf(id);
    return received.length === expected.length && timingSafeEqual(received, expected) ? id : null;
}
