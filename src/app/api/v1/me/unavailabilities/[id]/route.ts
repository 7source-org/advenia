import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { updateUnavailabilitySchema } from "@/features/unavailability/schemas";
import { deleteMyUnavailability, getMyUnavailability, updateMyUnavailability } from "@/features/unavailability/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };
const route = "/api/v1/me/unavailabilities/[id]";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const unavailability = await getMyUnavailability(actor, params.id);
    return NextResponse.json(unavailability, { headers: { ETag: etagOf(unavailability.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const validation = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updateUnavailabilitySchema(validation).parse(await optionalJson(request));
    const unavailability = await updateMyUnavailability(actor, params.id, input, expectedVersion(request));
    return NextResponse.json(unavailability, { headers: { ETag: etagOf(unavailability.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    await deleteMyUnavailability(actor, params.id, expectedVersion(request));
    return new NextResponse(null, { status: 204 });
});
