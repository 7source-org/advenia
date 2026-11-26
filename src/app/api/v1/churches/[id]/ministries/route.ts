import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { createMinistrySchema, listMinistriesQuery } from "@/features/ministries/schemas";
import { createMinistry, listMinistries } from "@/features/ministries/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };

const route = "/api/v1/churches/[id]/ministries";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listMinistries(context, listMinistriesQuery.parse(searchParams(request))));
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const ministry = await createMinistry(context, createMinistrySchema(t).parse(await request.json()));
    return NextResponse.json(ministry, { status: 201, headers: { ETag: etagOf(ministry.updatedAt) } });
});
