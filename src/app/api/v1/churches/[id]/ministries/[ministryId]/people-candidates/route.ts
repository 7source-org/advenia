import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listPeopleCandidatesQuery } from "@/features/ministries/schemas";
import { listPeopleCandidates } from "@/features/ministries/service";
import { apiHandler, peopleListParams } from "@/lib/api/handler";

type Params = { id: string; ministryId: string };

const route = "/api/v1/churches/[id]/ministries/[ministryId]/people-candidates";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(
        await listPeopleCandidates(context, params.ministryId, listPeopleCandidatesQuery.parse(peopleListParams(request))),
    );
});
