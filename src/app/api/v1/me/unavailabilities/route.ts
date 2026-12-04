import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { createUnavailabilitySchema, listUnavailabilitiesQuery } from "@/features/unavailability/schemas";
import { createMyUnavailability, listMyUnavailabilities } from "@/features/unavailability/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

const route = "/api/v1/me/unavailabilities";

export const GET = apiHandler({ route }, async (request, { actor }) =>
    NextResponse.json(await listMyUnavailabilities(actor, listUnavailabilitiesQuery.parse(searchParams(request))), {
        headers: { "Cache-Control": "no-store" },
    }),
);

export const POST = apiHandler({ route }, async (request, { actor }) => {
    const validation = await getTranslations({ locale: "en", namespace: "Validation" });
    const unavailability = await createMyUnavailability(actor, createUnavailabilitySchema(validation).parse(await optionalJson(request)));
    return NextResponse.json(unavailability, { status: 201, headers: { ETag: etagOf(unavailability.updatedAt) } });
});
