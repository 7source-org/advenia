import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { removeMinistryLeader } from "@/features/ministries/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; ministryId: string; userId: string };

const route = "/api/v1/churches/[id]/ministries/[ministryId]/leaders/[userId]";

export const DELETE = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    await removeMinistryLeader(await resolveChurchContext(actor, { id: params.id }), params.ministryId, params.userId);
    return new NextResponse(null, { status: 204 });
});
