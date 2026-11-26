import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { sendTestWebhook } from "@/features/webhooks/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; webhookId: string };

export const POST = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/webhooks/[webhookId]/test" },
    async (_request, { actor, params }) => {
        await sendTestWebhook(await resolveChurchContext(actor, { id: params.id }), params.webhookId);
        // Delivered in the background: follow it in GET /api/v1/churches/{id}/webhooks/{webhookId}/deliveries
        return new NextResponse(null, { status: 202 });
    },
);
