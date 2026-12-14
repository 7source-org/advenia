import { NextResponse } from "next/server";
import { reconcileResendWebhook } from "@/features/notifications/resend-delivery";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/webhooks/resend";

export const POST = apiHandler({ route, auth: false, idempotency: false }, async (request) => {
    await reconcileResendWebhook(new Uint8Array(await request.arrayBuffer()), {
        id: request.headers.get("svix-id"),
        timestamp: request.headers.get("svix-timestamp"),
        signature: request.headers.get("svix-signature"),
    });
    return new NextResponse(null, { status: 200 });
});
