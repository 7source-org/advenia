import { z } from "zod";

export const resendSendResponse = z.object({ id: z.uuid() });
export const resendErrorResponse = z.object({ name: z.string() });

export const resendWebhookEnvelope = z.object({ type: z.string() });
export const resendDeliveryWebhook = z.object({
    type: z.enum(["email.sent", "email.delivered", "email.delivery_delayed", "email.bounced", "email.failed", "email.suppressed"]),
    created_at: z.iso.datetime({ offset: true }),
    data: z.object({
        email_id: z.uuid(),
        tags: z.object({ advenia_send: z.uuid().optional() }).optional(),
    }),
});

export const resendMailSchema = z.object({
    from: z.string().optional(),
    to: z.string(),
    subject: z.string(),
    html: z.string(),
    text: z.string(),
    headers: z.record(z.string(), z.string()).optional(),
});
