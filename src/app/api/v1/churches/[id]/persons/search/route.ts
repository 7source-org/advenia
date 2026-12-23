import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listPersonsQuery } from "@/features/persons/schemas";
import { listPersons } from "@/features/persons/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

const route = "/api/v1/churches/[id]/persons/search";

export const POST = apiHandler<Params>({ route, scope: "read", idempotency: false }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listPersons(context, listPersonsQuery.parse(await optionalJson(request))));
});
