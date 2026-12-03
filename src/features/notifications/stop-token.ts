// "Stop reminders" tokens: the Person's id and an HMAC of it, so nothing is stored and every reminder carries one.
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

const key = () => createHmac("sha256", env.BETTER_AUTH_SECRET).update("advenia:stop-reminders:v1").digest();
const signatureOf = (personId: string) => createHmac("sha256", key()).update(personId).digest();

/** The token that turns this Person's reminders off. */
export const stopRemindersToken = (personId: string) => `${personId}.${signatureOf(personId).toString("base64url")}`;

/** The page a reminder's "stop reminders" link opens (it changes nothing until confirmed). */
export const stopRemindersUrl = (personId: string) => `${env.NEXT_PUBLIC_APP_URL}/stop-reminders/${stopRemindersToken(personId)}`;

/** Where a mail client posts a one-click unsubscribe (RFC 8058): the API's confirm action. */
export const stopRemindersPostUrl = (personId: string) =>
    `${env.NEXT_PUBLIC_APP_URL}/api/v1/stop-reminders/${stopRemindersToken(personId)}`;

/** The Person id a token proves, or null for an unknown, altered or malformed token. */
export function personIdOfStopToken(token: string): string | null {
    const [personId, signature, extra] = token.split(".");
    if (!personId || !signature || extra !== undefined || token.length > 200) return null;
    const received = Buffer.from(signature, "base64url");
    const expected = signatureOf(personId);
    return received.length === expected.length && timingSafeEqual(received, expected) ? personId : null;
}
