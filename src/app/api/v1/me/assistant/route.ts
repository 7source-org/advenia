import { NextResponse } from "next/server";
import { listAssistantAccess } from "@/features/assistant/service";
import { paginationQuery } from "@/lib/api/pagination";
import { apiHandler, searchParams } from "@/lib/api/handler";
export const GET = apiHandler({ route: "/api/v1/me/assistant", sessionOnly: true }, async (request, { actor }) =>
    NextResponse.json(await listAssistantAccess(actor, paginationQuery.parse(searchParams(request))), {
        headers: { "Cache-Control": "no-store" },
    }),
);
