import type { Prisma } from "@prisma/client";
import { render } from "@react-email/render";
import nodemailer, { type Transporter } from "nodemailer";
import type { ReactElement } from "react";
import { type Locale, isLocale } from "@/i18n/config";
import { env } from "@/lib/env";
import { ResendSendError, type ResendSend } from "@/lib/integrations/resend/client";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { logger } from "@/lib/logger";
import { submitResendEmail } from "./resend-submission";
import { type EmailTemplate, type EmailTemplates, buildEmail } from "./templates";

// Account e-mail and Notifications share the transport selected by the Instance.

export type EmailJob = {
    [T in EmailTemplate]: { template: T; to: string; locale: Locale; props: EmailTemplates[T] };
}[EmailTemplate];

/** Recipient's language: their preference, or the default. */
export const recipientLocale = (user: { locale?: string | null }): Locale => (isLocale(user.locale) ? user.locale : env.APP_DEFAULT_LOCALE);

export async function queueEmail(job: EmailJob, tx?: Prisma.TransactionClient) {
    await enqueue("email.send", job, tx ? transactionJobOptions(tx) : undefined);
}

/** A rendered message as handed to the selected provider. */
export type SentEmail = { from?: string; to: string; subject: string; html: string; text: string; headers?: Record<string, string> };
/** What sending needs of a transport: nodemailer's, or a test's stand-in. */
export type EmailTransport = { sendMail(mail: SentEmail): Promise<{ messageId?: string }> };

const globalForEmail = globalThis as unknown as { transport?: Transporter; override?: EmailTransport };

/** Replaces the SMTP transport (tests only: acceptance and provider failures without a mail server); undefined restores it. */
export function setEmailTransport(transport: EmailTransport | undefined) {
    globalForEmail.override = transport;
}

const configuredTransport = () => (env.EMAIL_TRANSPORT === "resend" ? Boolean(env.RESEND_API_KEY) : Boolean(env.SMTP_HOST));

/** Whether e-mail can go out through the selected provider or a test transport. */
export const emailConfigured = () => Boolean(globalForEmail.override) || configuredTransport();

/**
 * Renders and hands one e-mail to the provider, throwing its error: the caller decides about retries and records the
 * outcome. Logs carry no recipient nor subject.
 */
export async function deliverEmail(
    { to, locale, subject, element }: { to: string; locale: Locale; subject: string; element: ReactElement },
    { headers, send }: { headers?: Record<string, string>; send?: ResendSend } = {},
) {
    const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
    const mail: SentEmail = { from: env.EMAIL_FROM, to, subject, html, text, ...(headers && { headers }) };
    if (!globalForEmail.override && env.EMAIL_TRANSPORT === "resend") {
        if (!send) throw new Error("Resend requires a logical send identifier");
        const { messageId } = await submitResendEmail(mail, send);
        logger.info({ provider: "resend", messageId, kind: send.kind, locale }, "e-mail accepted by provider");
        return { resendMessageId: messageId };
    }
    const info = await (globalForEmail.override ?? transport()).sendMail(mail);
    logger.info({ locale, messageId: info.messageId }, "e-mail sent");
    return {};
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
export async function sendEmail(job: EmailJob, jobId?: string) {
    if (
        job.template === "retention-warning" &&
        !(await (await import("@/features/privacy/service")).shouldDeliverRetentionWarning(job.props.warning))
    )
        return;
    const { subject, element } = await buildEmail(job.template, job.locale, job.props as never);

    if (!configuredTransport()) {
        // No transport configured (e.g. a fresh clone): don't fail, make it visible. No recipient nor subject (they may name
        // people): logs carry no personal data
        logger.warn({ template: job.template }, "e-mail transport is not configured");
        if (job.template === "retention-warning") throw new Error("SMTP is required to deliver retention warnings");
        return;
    }
    try {
        await deliverEmail(
            { to: job.to, locale: job.locale, subject, element },
            { send: jobId ? { kind: "account", id: jobId } : undefined },
        );
    } catch (error) {
        if (!(error instanceof ResendSendError) || error.retryable) throw error;
        logger.warn({ provider: "resend", jobId, template: job.template, error: error.message }, "e-mail permanently rejected");
        return;
    }
    if (job.template === "retention-warning") {
        await (await import("@/features/privacy/service")).confirmRetentionWarning(job.props.warning);
    }
}
