import { expect } from "@playwright/test";
import { MAILPIT_URL } from "./accounts";

type MailpitMessage = { ID: string; Subject: string; Text: string; HTML: string };

/** The headers of a message Mailpit holds, each with its values. */
export async function emailHeaders(id: string): Promise<Record<string, string[]>> {
    return (await (await fetch(`${MAILPIT_URL}/api/v1/message/${id}/headers`)).json()) as Record<string, string[]>;
}

/**
 * Waits for the latest e-mail sent to `to` (e-mails go through the job queue, so they arrive a moment later), with a
 * subject and text matching when given, and returns it with the first link of the text body.
 */
export async function waitForEmail(
    to: string,
    { subject, text, timeout = 20_000 }: { subject?: RegExp; text?: RegExp; timeout?: number } = {},
) {
    let message: MailpitMessage | undefined;

    await expect
        .poll(
            async () => {
                const search = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
                const { messages } = (await search.json()) as { messages: { ID: string; Subject: string }[] };
                for (const candidate of messages.filter(({ Subject }) => !subject || subject.test(Subject))) {
                    const full = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${candidate.ID}`)).json()) as MailpitMessage;
                    if (text && !text.test(full.Text)) continue;
                    message = full;
                    return true;
                }
                return false;
            },
            { message: `e-mail to ${to}`, timeout, intervals: [500] },
        )
        .toBe(true);

    const link = message!.Text.match(/https?:\/\/\S+/)?.[0];
    return { ...message!, link };
}

/** How many e-mails sent to `to` have a subject matching `subject`, now (for asserting one was not sent). */
export async function countEmails(to: string, subject: RegExp) {
    const search = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages } = (await search.json()) as { messages: { Subject: string }[] };
    return messages.filter(({ Subject }) => subject.test(Subject)).length;
}
