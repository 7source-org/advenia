import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { updatePositionSchema } from "@/features/positions/schemas";
import { getPosition, updatePosition } from "@/features/positions/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; ministryId: string; positionId: string };
const route = "/api/v1/churches/[id]/ministries/[ministryId]/positions/[positionId]";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const position = await getPosition(context, params.ministryId, params.positionId);
    return NextResponse.json(position, { headers: { ETag: etagOf(position.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const validation = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updatePositionSchema(validation).parse(await optionalJson(request));
    const position = await updatePosition(context, params.ministryId, params.positionId, input, expectedVersion(request));
    return NextResponse.json(position, { headers: { ETag: etagOf(position.updatedAt) } });
});
