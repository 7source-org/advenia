// Response link tokens: the link's id and an HMAC of it, so the token itself is never stored.
import { env } from "@/lib/env";
import { signedIds } from "@/lib/security/signed-id";

const responseLinks = signedIds("advenia:response-link:v1");

/** The token of a Response link, as its URL carries it. */
export const responseLinkToken = (id: string) => responseLinks.tokenOf(id);

/** The page a Response link opens. */
export const responseLinkUrl = (id: string) => `${env.NEXT_PUBLIC_APP_URL}/respond/${responseLinkToken(id)}`;

/** The Response link id a token proves, or null for an unknown, altered or malformed token. */
export const responseLinkIdOf = (token: string): string | null => responseLinks.idOf(token);
