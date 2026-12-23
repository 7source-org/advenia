import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listMinistryPeopleQuery } from "@/features/ministries/schemas";
import { listMinistryPeople } from "@/features/ministries/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; ministryId: string };

const route = "/api/v1/churches/[id]/ministries/[ministryId]/people/search";

export const POST = apiHandler<Params>({ route, scope: "read", idempotency: false }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(
        await listMinistryPeople(context, params.ministryId, listMinistryPeopleQuery.parse(await optionalJson(request))),
    );
});
