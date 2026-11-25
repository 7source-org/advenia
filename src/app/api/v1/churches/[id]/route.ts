import { NextResponse } from "next/server";
import { getChurch } from "@/features/churches/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]" }, async (_request, { actor, params }) => {
    const church = await getChurch(actor, params.id);
    return NextResponse.json(church, { headers: { ETag: etagOf(church.updatedAt) } });
});
