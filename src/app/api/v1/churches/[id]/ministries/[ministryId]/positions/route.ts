import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { createPositionSchema, listPositionsQuery } from "@/features/positions/schemas";
import { createPosition, listPositions } from "@/features/positions/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string; ministryId: string };
const route = "/api/v1/churches/[id]/ministries/[ministryId]/positions";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listPositions(context, params.ministryId, listPositionsQuery.parse(searchParams(request))));
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const validation = await getTranslations({ locale: "en", namespace: "Validation" });
    const position = await createPosition(context, params.ministryId, createPositionSchema(validation).parse(await optionalJson(request)));
    return NextResponse.json(position, { status: 201, headers: { ETag: etagOf(position.updatedAt) } });
});
