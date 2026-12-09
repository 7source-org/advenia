import { NextResponse } from "next/server";
import { getWhatsAppAction } from "@/features/notifications/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";

export const GET = apiHandler<{ token: string }, false>(
    { route: "/api/v1/whatsapp-actions/[token]", auth: false },
    async (request, { actor, params }) =>
        NextResponse.json(await getWhatsAppAction(publicCaller(request, actor), params.token), {
            headers: { "Cache-Control": "no-store" },
        }),
);
