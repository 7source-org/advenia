import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { listWebhookDeliveries } from "@/features/webhooks/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string; webhookId: string };

export const GET = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/webhooks/[webhookId]/deliveries" },
    async (request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        const query = listWebhookDeliveriesQuery.parse(searchParams(request));
        return NextResponse.json(await listWebhookDeliveries(context, params.webhookId, query));
    },
);
