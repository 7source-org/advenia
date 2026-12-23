import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { personCountsQuery } from "@/features/persons/schemas";
import { countPersons } from "@/features/persons/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

const route = "/api/v1/churches/[id]/persons/counts/search";

export const POST = apiHandler<Params>({ route, scope: "read", idempotency: false }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await countPersons(context, personCountsQuery.parse(await optionalJson(request))));
});
