import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { updateChurchSchema } from "@/features/churches/schemas";
import { getChurch, updateChurch } from "@/features/churches/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]" }, async (_request, { actor, params }) => {
    const church = await getChurch(actor, params.id);
    return NextResponse.json(church, { headers: { ETag: etagOf(church.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route: "/api/v1/churches/[id]" }, async (request, { actor, params }) => {
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updateChurchSchema(t).parse(await request.json());
    const church = await updateChurch(actor, params.id, input, expectedVersion(request));
    return NextResponse.json(church, { headers: { ETag: etagOf(church.updatedAt) } });
});
