import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { updateWebhookEndpointSchema } from "@/features/webhooks/schemas";
import { deleteWebhookEndpoint, getWebhookEndpoint, updateWebhookEndpoint } from "@/features/webhooks/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/webhooks/[id]" }, async (_request, { actor, params }) =>
    NextResponse.json(await getWebhookEndpoint(actor, params.id)),
);

export const PATCH = apiHandler<Params>({ route: "/api/v1/webhooks/[id]" }, async (request, { actor, params }) => {
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updateWebhookEndpointSchema(t).parse(await request.json());
    return NextResponse.json(await updateWebhookEndpoint(actor, params.id, input));
});

export const DELETE = apiHandler<Params>({ route: "/api/v1/webhooks/[id]" }, async (_request, { actor, params }) => {
    await deleteWebhookEndpoint(actor, params.id);
    return new NextResponse(null, { status: 204 });
});
