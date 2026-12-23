import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { personCountsQuery } from "@/features/persons/schemas";
import { countPersons } from "@/features/persons/service";
import { apiHandler, peopleListParams } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/persons/counts" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await countPersons(context, personCountsQuery.parse(peopleListParams(request))));
});
