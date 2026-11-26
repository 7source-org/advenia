import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listWebhookEndpointsQuery, webhookEndpointInputSchema } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookEndpoints } from "@/features/webhooks/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/webhooks" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listWebhookEndpoints(context, listWebhookEndpointsQuery.parse(searchParams(request))));
});

export const POST = apiHandler<Params>({ route: "/api/v1/churches/[id]/webhooks" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const endpoint = await createWebhookEndpoint(context, webhookEndpointInputSchema(t).parse(await request.json()));
    return NextResponse.json(endpoint, { status: 201, headers: { ETag: etagOf(endpoint.updatedAt) } });
});
