import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listLeaderCandidatesQuery } from "@/features/ministries/schemas";
import { listLeaderCandidates } from "@/features/ministries/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; ministryId: string };

const route = "/api/v1/churches/[id]/ministries/[ministryId]/leader-candidates/search";

export const POST = apiHandler<Params>({ route, scope: "read", idempotency: false }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(
        await listLeaderCandidates(context, params.ministryId, listLeaderCandidatesQuery.parse(await optionalJson(request))),
    );
});
