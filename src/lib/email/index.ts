import type { Prisma } from "@prisma/client";
import { render } from "@react-email/render";
import nodemailer, { type Transporter } from "nodemailer";
import type { ReactElement } from "react";
import { type Locale, isLocale } from "@/i18n/config";
import { env } from "@/lib/env";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { logger } from "@/lib/logger";
import { type EmailTemplate, type EmailTemplates, buildEmail } from "./templates";

// E-mail is provider-agnostic: plain SMTP (Resend: smtp.resend.com, user "resend", password = API key).
// Always send through the queue (`queueEmail`) — retries on provider failures and no latency for the user.

export type EmailJob = {
    [T in EmailTemplate]: { template: T; to: string; locale: Locale; props: EmailTemplates[T] };
}[EmailTemplate];

/** Recipient's language: their preference, or the default. */
export const recipientLocale = (user: { locale?: string | null }): Locale => (isLocale(user.locale) ? user.locale : env.APP_DEFAULT_LOCALE);

export async function queueEmail(job: EmailJob, tx?: Prisma.TransactionClient) {
    await enqueue("email.send", job, tx ? transactionJobOptions(tx) : undefined);
}

/** A message as handed to the SMTP provider. */
export type SentEmail = { from?: string; to: string; subject: string; html: string; text: string; headers?: Record<string, string> };
/** What sending needs of a transport: nodemailer's, or a test's stand-in. */
export type EmailTransport = { sendMail(mail: SentEmail): Promise<{ messageId?: string }> };

const globalForEmail = globalThis as unknown as { transport?: Transporter; override?: EmailTransport };

/** Replaces the SMTP transport (tests only: acceptance and provider failures without a mail server); undefined restores it. */
export function setEmailTransport(transport: EmailTransport | undefined) {
    globalForEmail.override = transport;
}

/** Whether e-mail can go out: an SMTP host is configured, or a test transport is in place. */
export const emailConfigured = () => Boolean(globalForEmail.override ?? env.SMTP_HOST);

/**
 * Renders and hands one e-mail to the provider, throwing its error: the caller decides about retries and records the
 * outcome. Logs carry no recipient nor subject.
 */
export async function deliverEmail(
    { to, locale, subject, element }: { to: string; locale: Locale; subject: string; element: ReactElement },
    headers?: Record<string, string>,
) {
    const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
    const mail: SentEmail = { from: env.EMAIL_FROM, to, subject, html, text, ...(headers && { headers }) };
    const info = await (globalForEmail.override ?? transport()).sendMail(mail);
    logger.info({ locale, messageId: info.messageId }, "e-mail sent");
}

function transport() {
    globalForEmail.transport ??= nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    });
    return globalForEmail.transport;
}

/** Job handler of "email.send": renders the template in the recipient's language and sends it. */
export async function sendEmail(job: EmailJob) {
    if (
        job.template === "retention-warning" &&
        !(await (await import("@/features/privacy/service")).shouldDeliverRetentionWarning(job.props.warning))
    )
        return;
    const { subject, element } = await buildEmail(job.template, job.locale, job.props as never);

    if (!env.SMTP_HOST) {
        // No SMTP configured (e.g. a fresh clone): don't fail, make it visible. No recipient nor subject (they may name
        // people): logs carry no personal data
        logger.warn({ template: job.template }, "SMTP_HOST not set — e-mail not sent");
        if (job.template === "retention-warning") throw new Error("SMTP is required to deliver retention warnings");
        return;
    }
    const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
    const info = await (globalForEmail.override ?? transport()).sendMail({ from: env.EMAIL_FROM, to: job.to, subject, html, text });
    if (job.template === "retention-warning") {
        await (await import("@/features/privacy/service")).confirmRetentionWarning(job.props.warning);
    }
    logger.info({ template: job.template, messageId: info.messageId }, "e-mail sent");
}
