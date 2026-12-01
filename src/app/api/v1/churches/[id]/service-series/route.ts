import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { createServiceSeriesSchema } from "@/features/services/schemas";
import { createServiceSeries, listServiceSeries } from "@/features/services/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler, searchParams } from "@/lib/api/handler";
import { paginationQuery } from "@/lib/api/pagination";

type Params = { id: string };

const route = "/api/v1/churches/[id]/service-series";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listServiceSeries(context, paginationQuery.parse(searchParams(request))));
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const series = await createServiceSeries(context, createServiceSeriesSchema(t).parse(await optionalJson(request)));
    return NextResponse.json(series, { status: 201 });
});
