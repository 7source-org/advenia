import { z } from "zod";

export const resendSendResponse = z.object({ id: z.uuid() });
export const resendErrorResponse = z.object({ name: z.string() });

export const resendWebhookEnvelope = z.object({ type: z.string() });
export const resendDeliveryWebhook = z.object({
    type: z.enum(["email.sent", "email.delivered", "email.delivery_delayed", "email.bounced", "email.failed", "email.suppressed"]),
    created_at: z.iso.datetime({ offset: true }),
    data: z.object({
        email_id: z.uuid(),
        tags: z.object({ advenia_send: z.string().max(256).optional() }).optional(),
    }),
});

export const resendReferenceParts = z.tuple([z.enum(["account", "notification"]), z.uuid(), z.string()]);
