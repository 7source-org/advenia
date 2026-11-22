import { NextResponse } from "next/server";
import { sendTestWebhook } from "@/features/webhooks/service";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ id: string }>({ route: "/api/v1/webhooks/[id]/test" }, async (_request, { actor, params }) => {
    await sendTestWebhook(actor, params.id);
    // Delivered in the background: follow it in GET /api/v1/webhooks/{id}/deliveries
    return new NextResponse(null, { status: 202 });
});
