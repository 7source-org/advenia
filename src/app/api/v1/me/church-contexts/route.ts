import { NextResponse } from "next/server";
import { myChurchesQuery } from "@/features/churches/schemas";
import { listMyChurches } from "@/features/churches/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me/church-contexts" }, async (request, { actor }) => {
    const query = myChurchesQuery.parse(searchParams(request));
    return NextResponse.json(await listMyChurches(actor, query));
});
