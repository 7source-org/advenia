import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { pauseServiceSeriesSchema, serviceSeriesParams } from "@/features/services/schemas";
import { pauseServiceSeries } from "@/features/services/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; seriesId: string };

const route = "/api/v1/churches/[id]/service-series/[seriesId]/pause";

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const parsed = serviceSeriesParams.parse(params);
    const context = await resolveChurchContext(actor, { id: parsed.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = pauseServiceSeriesSchema(t).parse(await optionalJson(request));
    const series = await pauseServiceSeries(context, parsed.seriesId, input, expectedVersion(request));
    return NextResponse.json(series, { headers: { ETag: etagOf(series.updatedAt) } });
});
