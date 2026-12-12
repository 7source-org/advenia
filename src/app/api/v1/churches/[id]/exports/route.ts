import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { listChurchExportsQuery, requestChurchExportSchema } from "@/features/church-transfer/schemas";
import { listChurchExports, requestChurchExport } from "@/features/church-transfer/service";
import { resolveChurchContext } from "@/features/churches/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler, searchParams } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/exports";

export const GET = apiHandler<{ id: string }>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listChurchExports(context, listChurchExportsQuery.parse(searchParams(request))));
});

// No Idempotency-Key: it stores a fast hash of the body, which holds the password. A repeated request is refused by
// the one export in progress instead.
export const POST = apiHandler<{ id: string }>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = requestChurchExportSchema(t).parse(await optionalJson(request));
    return NextResponse.json(await requestChurchExport(context, input), { status: 201 });
});
