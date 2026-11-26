import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { getMinistry } from "@/features/ministries/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; ministryId: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/ministries/[ministryId]" }, async (_request, { actor, params }) => {
    const ministry = await getMinistry(await resolveChurchContext(actor, { id: params.id }), params.ministryId);
    return NextResponse.json(ministry, { headers: { ETag: etagOf(ministry.updatedAt) } });
});
