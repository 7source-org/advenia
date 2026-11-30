import { NextResponse } from "next/server";
import { myChurchContextsQuery } from "@/features/churches/schemas";
import { listMyChurchContexts } from "@/features/churches/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me/church-contexts" }, async (request, { actor }) => {
    const query = myChurchContextsQuery.parse(searchParams(request));
    return NextResponse.json(await listMyChurchContexts(actor, query));
});
