import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Standard Webhooks (https://www.standardwebhooks.com): headers `webhook-id`, `webhook-timestamp` and
// `webhook-signature: v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">`. Receivers can verify with any
// Standard Webhooks library (JS, Python, Go, Java...) using the endpoint secret.

const SECRET_PREFIX = "whsec_";

export const generateWebhookSecret = () => `${SECRET_PREFIX}${randomBytes(24).toString("base64")}`;

type SignInput = { secret: string; id: string; timestamp: number; body: string | Uint8Array };

export function signWebhook({ secret, id, timestamp, body }: SignInput) {
    const key = Buffer.from(secret.slice(SECRET_PREFIX.length), "base64");
    return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest("base64")}`;
}

/** Receiver side (also used by the tests): true when one of the signatures in the header matches. */
export function verifyWebhook(input: SignInput & { signatureHeader: string }) {
    const expected = Buffer.from(signWebhook(input));
    return input.signatureHeader.split(" ").some((candidate) => {
        const received = Buffer.from(candidate);
        return received.length === expected.length && timingSafeEqual(received, expected);
    });
}
