import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { archivePosition } from "@/features/positions/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; ministryId: string; positionId: string };
const route = "/api/v1/churches/[id]/ministries/[ministryId]/positions/[positionId]/archive";

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const position = await archivePosition(context, params.ministryId, params.positionId, expectedVersion(request));
    return NextResponse.json(position, { headers: { ETag: etagOf(position.updatedAt) } });
});
