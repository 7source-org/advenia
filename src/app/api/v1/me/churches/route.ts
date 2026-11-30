import { NextResponse } from "next/server";
import { paginationQuery } from "@/lib/api/pagination";
import { listMyChurches } from "@/features/privacy/service";
import { apiHandler, searchParams } from "@/lib/api/handler";
export const GET = apiHandler({ route: "/api/v1/me/churches" }, async (request, { actor }) => {
    return NextResponse.json(await listMyChurches(actor, paginationQuery.parse(searchParams(request))), {
        headers: { "Cache-Control": "no-store" },
    });
});
