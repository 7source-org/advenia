import { describe, expect, it } from "vitest";
import { generateWebhookSecret, signWebhook, verifyWebhook } from "./signature";

describe("webhook signature (Standard Webhooks)", () => {
    it("matches the reference vector of the specification", () => {
        const signature = signWebhook({
            secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
            id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
            timestamp: 1614265330,
            body: '{"test": 2432232314}',
        });
        expect(signature).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
    });

    it("verifies its own signatures and rejects tampered bodies", () => {
        const input = { secret: generateWebhookSecret(), id: "evt_1", timestamp: 1700000000, body: '{"a":1}' };
        const signatureHeader = `v1,other ${signWebhook(input)}`;

        expect(verifyWebhook({ ...input, signatureHeader })).toBe(true);
        expect(verifyWebhook({ ...input, body: '{"a":2}', signatureHeader })).toBe(false);
    });
});
