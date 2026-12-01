import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { getService } from "@/features/services/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; serviceId: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/services/[serviceId]" }, async (_request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const service = await getService(context, params.serviceId);
    return NextResponse.json(service, { headers: { ETag: etagOf(service.updatedAt) } });
});
