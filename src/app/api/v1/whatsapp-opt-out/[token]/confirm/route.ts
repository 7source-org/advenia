import { NextResponse } from "next/server";
import { confirmWhatsAppOptOut } from "@/features/whatsapp/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";

export const POST = apiHandler<{ token: string }, false>(
    { route: "/api/v1/whatsapp-opt-out/[token]/confirm", auth: false, rateLimit: { points: 30, duration: 60 } },
    async (request, { actor, params }) =>
        NextResponse.json(await confirmWhatsAppOptOut(publicCaller(request, actor), params.token), {
            headers: { "Cache-Control": "no-store" },
        }),
);
