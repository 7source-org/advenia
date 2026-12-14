import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { ResendSendError, type ResendSend, sendResendEmail } from "@/lib/integrations/resend/client";
import { resendMailSchema } from "@/lib/integrations/resend/schemas";
import type { SentEmail } from ".";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const RETRY_WINDOW_MS = 24 * 60 * 60_000;
function sealingKey() {
    if (!env.RESEND_API_KEY) throw new ResendSendError("Resend API key is not configured.", false);
    return Buffer.from(hkdfSync("sha256", env.RESEND_API_KEY, "", "advenia resend queued mail", 32));
}

function sealMail(mail: SentEmail, sendKey: string) {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", sealingKey(), nonce).setAAD(Buffer.from(sendKey));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(mail), "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString("base64");
}

function openMail(value: string, sendKey: string) {
    const bytes = Buffer.from(value, "base64");
    const decipher = createDecipheriv("aes-256-gcm", sealingKey(), bytes.subarray(0, NONCE_BYTES)).setAAD(Buffer.from(sendKey));
    decipher.setAuthTag(bytes.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
    const plain = Buffer.concat([decipher.update(bytes.subarray(NONCE_BYTES + TAG_BYTES)), decipher.final()]);
    return resendMailSchema.parse(JSON.parse(plain.toString()));
}

export async function submitResendEmail(mail: SentEmail, send: ResendSend) {
    const sendKey = `${send.kind}/${send.id}`;
    const prepared = await db.$transaction(async (tx) => {
        if (send.kind === "notification") {
            // Share the delivery row lock with Removal, which clears the address and any prepared payload.
            const rows = await tx.$queryRaw<{ id: string }[]>`
                SELECT id FROM "notificationDelivery"
                WHERE id = ${send.id} AND channel = 'email' AND status = 'pending' AND address IS NOT NULL
                FOR UPDATE
            `;
            if (!rows.length) throw new ResendSendError("E-mail delivery is no longer eligible.", false);
            const current = await tx.$queryRaw<{ id: string }[]>`
                SELECT n.id FROM "notification" n
                JOIN "notificationDelivery" d ON d."notificationId" = n.id
                WHERE d.id = ${send.id} AND n."updatedAt" = ${send.notificationUpdatedAt}
                FOR SHARE OF n
            `;
            if (!current.length) throw new ResendSendError("Notification changed while preparing the e-mail.", true);
        }
        await tx.resendSubmission.createMany({
            data: {
                sendKey,
                notificationDeliveryId: send.kind === "notification" ? send.id : null,
                sealedMail: sealMail(mail, sendKey),
                createdAt: new Date(),
            },
            skipDuplicates: true,
        });
        return tx.resendSubmission.findUniqueOrThrow({
            where: { sendKey },
            select: { id: true, messageId: true, sealedMail: true, createdAt: true },
        });
    });
    if (prepared.messageId) return { messageId: prepared.messageId };
    if (!prepared.sealedMail || Date.now() - prepared.createdAt.getTime() >= RETRY_WINDOW_MS) {
        throw new ResendSendError("Resend retry window has closed.", false);
    }

    let original: SentEmail;
    try {
        original = openMail(prepared.sealedMail, sendKey);
    } catch {
        throw new ResendSendError("Could not read the prepared Resend e-mail.", false);
    }
    try {
        const { messageId } = await sendResendEmail(original, send, prepared.id);
        const bound = await db.resendSubmission.updateMany({
            where: { id: prepared.id, OR: [{ messageId: null }, { messageId }] },
            data: { messageId, sealedMail: null },
        });
        if (!bound.count) throw new ResendSendError("Resend returned a different message identifier.", false);
        return { messageId };
    } catch (error) {
        // A signed receipt can bind the provider ID even when the HTTP response times out.
        const receipt = await db.resendSubmission.findUnique({ where: { id: prepared.id }, select: { messageId: true } });
        if (receipt?.messageId) return { messageId: receipt.messageId };
        if (error instanceof ResendSendError && !error.retryable) {
            await db.resendSubmission.updateMany({ where: { id: prepared.id }, data: { sealedMail: null } });
        }
        throw error;
    }
}

export async function expireResendSubmissions(now = new Date()) {
    const cleared = await db.resendSubmission.updateMany({
        where: { createdAt: { lte: new Date(now.getTime() - RETRY_WINDOW_MS) }, sealedMail: { not: null } },
        data: { sealedMail: null },
    });
    const removed = await db.resendSubmission.deleteMany({
        where: { notificationDeliveryId: null, createdAt: { lt: new Date(now.getTime() - 30 * 24 * 60 * 60_000) } },
    });
    return cleared.count + removed.count;
}
