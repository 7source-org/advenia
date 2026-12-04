import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { createUnavailabilitySchema, listUnavailabilitiesQuery } from "@/features/unavailability/schemas";
import { createChurchUnavailability, listChurchUnavailabilities } from "@/features/unavailability/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string; personId: string };
const route = "/api/v1/churches/[id]/persons/[personId]/unavailabilities";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const query = listUnavailabilitiesQuery.parse(searchParams(request));
    return NextResponse.json(await listChurchUnavailabilities(context, params.personId, query), {
        headers: { "Cache-Control": "no-store" },
    });
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const validation = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = createUnavailabilitySchema(validation).parse(await optionalJson(request));
    const unavailability = await createChurchUnavailability(context, params.personId, input);
    return NextResponse.json(unavailability, { status: 201, headers: { ETag: etagOf(unavailability.updatedAt) } });
});
