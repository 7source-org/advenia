import { createHmac } from "node:crypto";
import type { SentEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { resendErrorResponse, resendSendResponse } from "./schemas";

export type ResendSend = { kind: "account" | "notification"; id: string };

export function resendReference({ kind, id }: ResendSend) {
    const reference = `${kind}_${id}`;
    const signature = createHmac("sha256", env.BETTER_AUTH_SECRET).update(`advenia-resend:${reference}`).digest("hex");
    return `${reference}_${signature}`;
}

export class ResendSendError extends Error {
    constructor(
        message: string,
        readonly retryable: boolean,
    ) {
        super(message);
        this.name = "ResendSendError";
    }
}

export async function sendResendEmail(mail: SentEmail, send: ResendSend) {
    const log = await getLogger();
    const startedAt = performance.now();
    let response: Response;
    try {
        response = await fetch(new URL("/emails", env.RESEND_API_URL), {
            method: "POST",
            headers: {
                Authorization: `Bearer ${env.RESEND_API_KEY}`,
                "Content-Type": "application/json",
                "Idempotency-Key": `advenia/${send.kind}/${send.id}`,
            },
            body: JSON.stringify({ ...mail, to: [mail.to], tags: [{ name: "advenia_send", value: resendReference(send) }] }),
            redirect: "error",
            signal: AbortSignal.timeout(env.RESEND_TIMEOUT_MS),
        });
    } catch {
        throw new ResendSendError("Could not reach Resend.", true);
    }
    log.info({
        provider: "resend",
        method: "POST",
        path: "/emails",
        status: response.status,
        durationMs: Math.round(performance.now() - startedAt),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
        const error = resendErrorResponse.safeParse(body);
        const name = error.success ? error.data.name : undefined;
        const retryable =
            response.status >= 500 ||
            response.status === 408 ||
            (response.status === 429 && name !== "daily_quota_exceeded" && name !== "monthly_quota_exceeded") ||
            (response.status === 409 && name === "concurrent_idempotent_requests");
        throw new ResendSendError(`Resend rejected the e-mail (HTTP ${response.status}).`, retryable);
    }
    const result = resendSendResponse.safeParse(body);
    if (!result.success) throw new ResendSendError("Resend returned an invalid e-mail identifier.", true);
    return { messageId: result.data.id };
}
