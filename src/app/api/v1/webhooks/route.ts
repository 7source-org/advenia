import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { listWebhookEndpointsQuery, webhookEndpointInputSchema } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookEndpoints } from "@/features/webhooks/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/webhooks" }, async (request, { actor }) =>
    NextResponse.json(await listWebhookEndpoints(actor, listWebhookEndpointsQuery.parse(searchParams(request)))),
);

export const POST = apiHandler({ route: "/api/v1/webhooks" }, async (request, { actor }) => {
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = webhookEndpointInputSchema(t).parse(await request.json());
    return NextResponse.json(await createWebhookEndpoint(actor, input), { status: 201 });
});
