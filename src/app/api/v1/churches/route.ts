import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { createChurchSchema, listChurchesQuery } from "@/features/churches/schemas";
import { createChurch, listChurches } from "@/features/churches/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/churches" }, async (request, { actor }) => {
    const query = listChurchesQuery.parse(searchParams(request));
    return NextResponse.json(await listChurches(actor, query));
});

export const POST = apiHandler({ route: "/api/v1/churches" }, async (request, { actor }) => {
    const input = createChurchSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json());
    const church = await createChurch(actor, input);
    return NextResponse.json(church, { status: 201, headers: { ETag: etagOf(church.updatedAt) } });
});
