import { ApiError } from "@/lib/api/errors";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { resendDeliveryWebhook, resendWebhookEnvelope } from "@/lib/integrations/resend/schemas";
import { getLogger } from "@/lib/logger";
import { verifyWebhook } from "@/lib/webhooks/signature";

type WebhookHeaders = { id: string | null; timestamp: string | null; signature: string | null };

const statusOf = {
    "email.sent": "accepted",
    "email.delivery_delayed": "accepted",
    "email.delivered": "delivered",
    "email.bounced": "failed",
    "email.failed": "failed",
    "email.suppressed": "failed",
} as const;

export async function reconcileResendWebhook(body: Uint8Array, headers: WebhookHeaders) {
    const { id, signature } = headers;
    const timestamp = Number(headers.timestamp);
    const secret = env.RESEND_WEBHOOK_SECRET;
    if (
        !secret ||
        !id ||
        id.length > 256 ||
        !signature ||
        !/^\d{1,12}$/.test(headers.timestamp ?? "") ||
        Math.abs(Date.now() / 1000 - timestamp) > 5 * 60 ||
        !verifyWebhook({ secret, id, timestamp, body, signatureHeader: signature })
    ) {
        throw ApiError.unauthorized("Invalid Resend webhook signature");
    }

    let payload: unknown;
    try {
        payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
        throw ApiError.badRequest("Invalid Resend webhook JSON");
    }
    const { type } = resendWebhookEnvelope.parse(payload);
    if (!Object.hasOwn(statusOf, type)) return;
    const event = resendDeliveryWebhook.parse(payload);

    const reference = event.data.tags?.advenia_send;
    if (!reference) return;

    const status = statusOf[event.type];
    const at = new Date(event.created_at);
    const messageId = event.data.email_id;
    const recorded = await db.$transaction(async (tx) => {
        const receipt = await tx.resendWebhookEvent.createMany({ data: { id }, skipDuplicates: true });
        if (!receipt.count) return;
        const submission = await tx.resendSubmission.findUnique({
            where: { id: reference },
            select: { notificationDeliveryId: true },
        });
        if (!submission) return;
        const deliveryId = submission.notificationDeliveryId;
        if (deliveryId) {
            // Acquire locks in the same order as submission preparation and recipient Removal.
            await tx.$queryRaw`SELECT id FROM "notificationDelivery" WHERE id = ${deliveryId} FOR UPDATE`;
        }
        const bound = await tx.resendSubmission.updateMany({
            where: { id: reference, OR: [{ messageId: null }, { messageId }] },
            data: { messageId, sealedMail: null },
        });
        if (!bound.count) return;
        if (!deliveryId) {
            const changed = await tx.resendSubmission.updateMany({
                where: {
                    id: reference,
                    OR: [
                        { accountStatus: null },
                        ...(status === "accepted"
                            ? []
                            : [
                                  { accountStatus: "accepted" },
                                  { accountStatusAt: { lt: at } },
                                  ...(status === "failed" ? [{ accountStatusAt: at, accountStatus: "delivered" }] : []),
                              ]),
                    ],
                },
                data: { accountStatus: status, accountStatusAt: at },
            });
            if (changed.count) return "account";
            return;
        }
        const changed = await tx.notificationDelivery.updateMany({
            where: {
                id: deliveryId,
                OR: [
                    { resendStatus: null },
                    ...(status === "accepted"
                        ? []
                        : [
                              { resendStatus: "accepted" },
                              { resendStatusAt: { lt: at } },
                              ...(status === "failed" ? [{ resendStatusAt: at, resendStatus: "delivered" }] : []),
                          ]),
                ],
            },
            data: { resendStatus: status, resendStatusAt: at },
        });
        if (changed.count) return "notification";
    });
    if (recorded) {
        const log = await getLogger();
        log.info(
            { provider: "resend", messageId, kind: recorded, event: event.type, status, eventAt: at.toISOString() },
            "e-mail delivery reported",
        );
    }
}

/** Bounds the retention of webhook event identifiers independently of the Notification lifetime. */
export async function deleteOldResendWebhookEvents(now = new Date()) {
    const { count } = await db.resendWebhookEvent.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - 30 * 24 * 60 * 60_000) } },
    });
    return count;
}
