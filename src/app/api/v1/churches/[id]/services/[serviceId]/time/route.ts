import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { resolveServiceTimeSchema, serviceParams } from "@/features/services/schemas";
import { resolveServiceTime } from "@/features/services/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; serviceId: string };

export const PATCH = apiHandler<Params>(
    { route: "/api/v1/churches/[id]/services/[serviceId]/time" },
    async (request, { actor, params }) => {
        const parsed = serviceParams.parse(params);
        const context = await resolveChurchContext(actor, { id: parsed.id });
        const t = await getTranslations({ locale: "en", namespace: "Validation" });
        const input = resolveServiceTimeSchema(t).parse(await optionalJson(request));
        const service = await resolveServiceTime(context, parsed.serviceId, input, expectedVersion(request));
        return NextResponse.json(service, { headers: { ETag: etagOf(service.updatedAt) } });
    },
);
