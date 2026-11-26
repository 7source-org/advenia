import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listMinistryLeadersQuery, nameMinistryLeaderSchema } from "@/features/ministries/schemas";
import { listMinistryLeaders, nameMinistryLeader } from "@/features/ministries/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string; ministryId: string };

const route = "/api/v1/churches/[id]/ministries/[ministryId]/leaders";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listMinistryLeaders(context, params.ministryId, listMinistryLeadersQuery.parse(searchParams(request))));
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const { leader, added } = await nameMinistryLeader(context, params.ministryId, nameMinistryLeaderSchema(t).parse(await request.json()));
    // Already leading: nothing was created
    return NextResponse.json(leader, { status: added ? 201 : 200 });
});
