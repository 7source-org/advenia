import { NextResponse } from "next/server";
import { getMyChurch } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";
export const GET = apiHandler<{ churchId: string }>({ route: "/api/v1/me/churches/[churchId]" }, async (_request, { actor, params }) => {
    return NextResponse.json(await getMyChurch(actor, params.churchId), { headers: { "Cache-Control": "no-store" } });
});
