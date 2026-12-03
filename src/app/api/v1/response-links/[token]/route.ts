import { NextResponse } from "next/server";
import { getResponseLink } from "@/features/response-links/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
export const GET = apiHandler<{ token: string }, false>(
    { route: "/api/v1/response-links/[token]", auth: false },
    async (request, { actor, params }) =>
        NextResponse.json(await getResponseLink(publicCaller(request, actor), params.token), { headers: { "Cache-Control": "no-store" } }),
);
