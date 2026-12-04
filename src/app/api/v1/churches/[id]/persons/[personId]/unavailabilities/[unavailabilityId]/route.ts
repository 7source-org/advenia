import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { updateUnavailabilitySchema } from "@/features/unavailability/schemas";
import { deleteChurchUnavailability, getChurchUnavailability, updateChurchUnavailability } from "@/features/unavailability/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; personId: string; unavailabilityId: string };
const route = "/api/v1/churches/[id]/persons/[personId]/unavailabilities/[unavailabilityId]";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const unavailability = await getChurchUnavailability(context, params.personId, params.unavailabilityId);
    return NextResponse.json(unavailability, { headers: { ETag: etagOf(unavailability.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const validation = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updateUnavailabilitySchema(validation).parse(await optionalJson(request));
    const unavailability = await updateChurchUnavailability(
        context,
        params.personId,
        params.unavailabilityId,
        input,
        expectedVersion(request),
    );
    return NextResponse.json(unavailability, { headers: { ETag: etagOf(unavailability.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    await deleteChurchUnavailability(context, params.personId, params.unavailabilityId, expectedVersion(request));
    return new NextResponse(null, { status: 204 });
});
