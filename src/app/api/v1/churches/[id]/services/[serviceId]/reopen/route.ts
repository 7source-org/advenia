import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { setServiceStatus } from "@/features/services/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; serviceId: string };

export const POST = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/services/[serviceId]/reopen" },
    async (request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        const service = await setServiceStatus(context, params.serviceId, "scheduled", expectedVersion(request));
        return NextResponse.json(service, { headers: { ETag: etagOf(service.updatedAt) } });
    },
);
