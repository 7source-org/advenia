import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { redeliverWebhook } from "@/features/webhooks/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; webhookId: string; deliveryId: string };

export const POST = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/webhooks/[webhookId]/deliveries/[deliveryId]/redeliver" },
    async (_request, { actor, params }) => {
        await redeliverWebhook(await resolveChurchContext(actor, { id: params.id }), params.webhookId, params.deliveryId);
        return new NextResponse(null, { status: 202 });
    },
);
