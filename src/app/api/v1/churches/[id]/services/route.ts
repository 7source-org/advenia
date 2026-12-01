import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { createServiceSchema, listServicesQuery, serviceChurchParams } from "@/features/services/schemas";
import { createService, listServices } from "@/features/services/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };

const route = "/api/v1/churches/[id]/services";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const parsed = serviceChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id: parsed.id });
    return NextResponse.json(await listServices(context, listServicesQuery.parse(searchParams(request))));
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const parsed = serviceChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id: parsed.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const service = await createService(context, createServiceSchema(t).parse(await optionalJson(request)));
    return NextResponse.json(service, { status: 201, headers: { ETag: etagOf(service.updatedAt) } });
});
