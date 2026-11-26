import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { addFromMinistryCatalogSchema } from "@/features/ministries/schemas";
import { addFromMinistryCatalog, getMinistryCatalog } from "@/features/ministries/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

const route = "/api/v1/churches/[id]/ministry-catalog";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json({ data: await getMinistryCatalog(context) });
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const ministries = await addFromMinistryCatalog(context, addFromMinistryCatalogSchema(t).parse(await request.json()));
    return NextResponse.json({ data: ministries }, { status: 201 });
});
