import { NextResponse } from "next/server";
import { redeliverWebhook } from "@/features/webhooks/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; deliveryId: string };

export const POST = apiHandler<Params>(
    { route: "/api/v1/webhooks/[id]/deliveries/[deliveryId]/redeliver" },
    async (_request, { actor, params }) => {
        await redeliverWebhook(actor, params.id, params.deliveryId);
        return new NextResponse(null, { status: 202 });
    },
);
