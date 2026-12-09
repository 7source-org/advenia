import { NextResponse } from "next/server";
import { reconcileMetaWebhook, verifyMetaWebhook } from "@/features/whatsapp/service";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/webhooks/meta";

/** Meta's subscription handshake: echoes the challenge when the verify token matches. */
export const GET = apiHandler({ route, auth: false }, async (request) => {
    const query = new URL(request.url).searchParams;
    const challenge = await verifyMetaWebhook(query.get("hub.mode"), query.get("hub.verify_token"), query.get("hub.challenge"));
    return new NextResponse(challenge, { headers: { "content-type": "text/plain" } });
});

export const POST = apiHandler({ route, auth: false, idempotency: false }, async (request) => {
    // The signature covers the exact bytes Meta sent
    await reconcileMetaWebhook(await request.text(), request.headers.get("x-hub-signature-256"));
    return new NextResponse(null, { status: 200 });
});
