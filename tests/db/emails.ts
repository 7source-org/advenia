// The e-mails services queued, whichever way they go out: plain account e-mails (`email.send`) and Notification
// deliveries (`notification.deliver`), the latter built as the worker would send them now.
import { notificationEmailOf } from "@/features/notifications/service";
import { db } from "@/lib/db";
import type { EmailJob } from "@/lib/email";
import type { JobPayloads } from "@/lib/jobs/definitions";

/** Every queued e-mail, in the order it was queued. */
export async function queuedEmails(): Promise<EmailJob[]> {
    const exists = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`;
    if (!exists[0]?.exists) return [];
    const rows = await db.$queryRaw<{ name: string; data: unknown }[]>`
        SELECT name, data FROM pgboss.job WHERE name IN ('email.send', 'notification.deliver') ORDER BY created_on, id`;
    const emails: EmailJob[] = [];
    for (const { name, data } of rows) {
        const email = name === "email.send" ? (data as EmailJob) : await notificationEmailOf(data as JobPayloads["notification.deliver"]);
        if (email) emails.push(email);
    }
    return emails;
}
