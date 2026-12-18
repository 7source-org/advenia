import { NextResponse } from "next/server";
import { paginationQuery } from "@/lib/api/pagination";
import { listTasks } from "@/features/assistant/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };
const route = "/api/v1/me/assistant/[id]/tasks";

export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const query = paginationQuery.parse(searchParams(request));
    return NextResponse.json(await listTasks(actor, params.id, query), { headers: { "Cache-Control": "no-store" } });
});
