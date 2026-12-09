import { NextResponse } from "next/server";
import { reconcileEvolutionDelivery } from "@/features/notifications/evolution-delivery";
import { ApiError } from "@/lib/api/errors";
import { apiHandler } from "@/lib/api/handler";
import { evolutionDeliveryWebhookSchema } from "@/lib/integrations/evolution/schemas";

export const POST = apiHandler({ route: "/api/v1/webhooks/evolution", auth: false }, async (request) => {
    const token = request.headers.get("x-advenia-evolution-token");
    if (!token) throw ApiError.unauthorized();
    const body: unknown = await request.json().catch(() => {
        throw ApiError.badRequest("Invalid JSON body");
    });
    const event = evolutionDeliveryWebhookSchema.parse(body);
    await reconcileEvolutionDelivery(token, event);
    return new NextResponse(null, { status: 204 });
});
