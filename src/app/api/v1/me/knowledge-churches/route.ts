import { NextResponse } from "next/server";
import { delegatedChurches } from "@/features/assistant/service";
import { paginationQuery } from "@/lib/api/pagination";
import { apiHandler, searchParams } from "@/lib/api/handler";
export const GET = apiHandler({ route: "/api/v1/me/knowledge-churches", sessionOnly: true }, async (request, { actor }) =>
    NextResponse.json(await delegatedChurches(actor, paginationQuery.parse(searchParams(request))), {
        headers: { "Cache-Control": "no-store" },
    }),
);
