import { expect } from "@playwright/test";
import { MAILPIT_URL } from "./accounts";

type MailpitMessage = { ID: string; Subject: string; Text: string; HTML: string };

/**
 * Waits for the latest e-mail sent to `to` (e-mails go through the job queue, so they arrive a moment later)
 * and returns it with the first link of the text body.
 */
export async function waitForEmail(to: string, { subject }: { subject?: RegExp } = {}) {
    let message: MailpitMessage | undefined;

    await expect
        .poll(
            async () => {
                const search = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
                const { messages } = (await search.json()) as { messages: { ID: string; Subject: string }[] };
                const match = messages.find((candidate) => !subject || subject.test(candidate.Subject));
                if (!match) return false;
                message = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${match.ID}`)).json()) as MailpitMessage;
                return true;
            },
            { message: `e-mail to ${to}`, timeout: 20_000, intervals: [500] },
        )
        .toBe(true);

    const link = message!.Text.match(/https?:\/\/\S+/)?.[0];
    return { ...message!, link };
}
