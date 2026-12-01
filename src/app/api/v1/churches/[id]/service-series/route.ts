import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { createServiceSeriesSchema, serviceChurchParams } from "@/features/services/schemas";
import { createServiceSeries, listServiceSeries } from "@/features/services/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";
import { paginationQuery } from "@/lib/api/pagination";

type Params = { id: string };

const route = "/api/v1/churches/[id]/service-series";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const parsed = serviceChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id: parsed.id });
    const [series, t] = await Promise.all([
        listServiceSeries(context, paginationQuery.parse(searchParams(request))),
        getTranslations({ locale: "en", namespace: "Services" }),
    ]);
    return NextResponse.json({
        ...series,
        suggestions: series.suggestions.map((suggestion) => ({ ...suggestion, name: t(`suggestions.${suggestion.key}`) })),
    });
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const parsed = serviceChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id: parsed.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const series = await createServiceSeries(context, createServiceSeriesSchema(t).parse(await optionalJson(request)));
    return NextResponse.json(series, { status: 201, headers: { ETag: etagOf(series.updatedAt) } });
});
