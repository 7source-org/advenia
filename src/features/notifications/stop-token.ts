// "Stop reminders" tokens: the Person's id and an HMAC of it, so nothing is stored and every reminder carries one.
import { env } from "@/lib/env";
import { signedIds } from "@/lib/security/signed-id";

const stopLinks = signedIds("advenia:stop-reminders:v1");

/** The token that turns this Person's reminders off. */
export const stopRemindersToken = (personId: string) => stopLinks.tokenOf(personId);

/** The page a "stop reminders" token opens (it changes nothing until confirmed). */
export const stopRemindersUrlOf = (token: string) => `${env.NEXT_PUBLIC_APP_URL}/stop-reminders/${encodeURIComponent(token)}`;

/** The page a reminder's "stop reminders" link opens. */
export const stopRemindersUrl = (personId: string) => stopRemindersUrlOf(stopRemindersToken(personId));

/**
 * A reminder's `List-Unsubscribe` address: a mail client posts its one-click unsubscribe there (RFC 8058), and one
 * without it opens the address in a browser, which lands on the page.
 */
export const stopRemindersPostUrl = (personId: string) =>
    `${env.NEXT_PUBLIC_APP_URL}/api/v1/stop-reminders/${stopRemindersToken(personId)}/stop`;

/** The Person id a token proves, or null for an unknown, altered or malformed token. */
export const personIdOfStopToken = (token: string): string | null => stopLinks.idOf(token);
