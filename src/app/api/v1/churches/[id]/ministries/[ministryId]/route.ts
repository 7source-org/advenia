import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { updateMinistrySchema } from "@/features/ministries/schemas";
import { deleteMinistry, getMinistry, updateMinistry } from "@/features/ministries/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; ministryId: string };

const route = "/api/v1/churches/[id]/ministries/[ministryId]";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const ministry = await getMinistry(await resolveChurchContext(actor, { id: params.id }), params.ministryId);
    return NextResponse.json(ministry, { headers: { ETag: etagOf(ministry.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updateMinistrySchema(t).parse(await request.json());
    const ministry = await updateMinistry(context, params.ministryId, input, expectedVersion(request));
    return NextResponse.json(ministry, { headers: { ETag: etagOf(ministry.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    await deleteMinistry(await resolveChurchContext(actor, { id: params.id }), params.ministryId);
    return new NextResponse(null, { status: 204 });
});
