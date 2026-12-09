import { NextResponse } from "next/server";
import { getWhatsAppOptOut } from "@/features/whatsapp/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";

export const GET = apiHandler<{ token: string }, false>(
    { route: "/api/v1/whatsapp-opt-out/[token]", auth: false },
    async (request, { actor, params }) =>
        NextResponse.json(await getWhatsAppOptOut(publicCaller(request, actor), params.token), {
            headers: { "Cache-Control": "no-store" },
        }),
);
