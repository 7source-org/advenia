import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { updateServiceSchema, serviceParams } from "@/features/services/schemas";
import { deleteService, getService, updateService } from "@/features/services/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; serviceId: string };

const route = "/api/v1/churches/[id]/services/[serviceId]";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const parsed = serviceParams.parse(params);
    const context = await resolveChurchContext(actor, { id: parsed.id });
    const service = await getService(context, parsed.serviceId);
    return NextResponse.json(service, { headers: { ETag: etagOf(service.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const parsed = serviceParams.parse(params);
    const context = await resolveChurchContext(actor, { id: parsed.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updateServiceSchema(t).parse(await optionalJson(request));
    const service = await updateService(context, parsed.serviceId, input, expectedVersion(request));
    return NextResponse.json(service, { headers: { ETag: etagOf(service.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const parsed = serviceParams.parse(params);
    const context = await resolveChurchContext(actor, { id: parsed.id });
    await deleteService(context, parsed.serviceId, expectedVersion(request));
    return new NextResponse(null, { status: 204 });
});
