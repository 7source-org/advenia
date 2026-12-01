import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { serviceParams } from "@/features/services/schemas";
import { changeServiceStatus } from "@/features/services/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; serviceId: string };

export const POST = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/services/[serviceId]/cancel" },
    async (request, { actor, params }) => {
        const parsed = serviceParams.parse(params);
        const context = await resolveChurchContext(actor, { id: parsed.id });
        const service = await changeServiceStatus(context, parsed.serviceId, "cancel", expectedVersion(request));
        return NextResponse.json(service, { headers: { ETag: etagOf(service.updatedAt) } });
    },
);
