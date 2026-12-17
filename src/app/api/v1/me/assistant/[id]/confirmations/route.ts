import { NextResponse } from "next/server";
import { confirmationsQuery } from "@/features/assistant/schemas";
import { listConfirmations } from "@/features/assistant/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };
const route = "/api/v1/me/assistant/[id]/confirmations";

export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const query = confirmationsQuery.parse(searchParams(request));
    return NextResponse.json(await listConfirmations(actor, params.id, query), { headers: { "Cache-Control": "no-store" } });
});
