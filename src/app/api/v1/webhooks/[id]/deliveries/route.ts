import { NextResponse } from "next/server";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { listWebhookDeliveries } from "@/features/webhooks/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>({ route: "/api/v1/webhooks/[id]/deliveries" }, async (request, { actor, params }) => {
    const query = listWebhookDeliveriesQuery.parse(searchParams(request));
    return NextResponse.json(await listWebhookDeliveries(actor, params.id, query));
});
