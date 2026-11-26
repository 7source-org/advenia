import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { updateWebhookEndpointSchema } from "@/features/webhooks/schemas";
import { deleteWebhookEndpoint, getWebhookEndpoint, updateWebhookEndpoint } from "@/features/webhooks/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; webhookId: string };

const route = "/api/v1/churches/[id]/webhooks/[webhookId]";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const endpoint = await getWebhookEndpoint(await resolveChurchContext(actor, { id: params.id }), params.webhookId);
    return NextResponse.json(endpoint, { headers: { ETag: etagOf(endpoint.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updateWebhookEndpointSchema(t).parse(await request.json());
    const endpoint = await updateWebhookEndpoint(context, params.webhookId, input, expectedVersion(request));
    return NextResponse.json(endpoint, { headers: { ETag: etagOf(endpoint.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    await deleteWebhookEndpoint(await resolveChurchContext(actor, { id: params.id }), params.webhookId);
    return new NextResponse(null, { status: 204 });
});
