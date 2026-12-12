import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { listChurchImports, startChurchImport } from "@/features/church-transfer/church-import";
import { listChurchImportsQuery, startChurchImportSchema } from "@/features/church-transfer/schemas";
import { optionalJson } from "@/lib/api/body";
import { apiHandler, searchParams } from "@/lib/api/handler";

const route = "/api/v1/church-imports";

export const GET = apiHandler({ route, sessionOnly: true }, async (request, { actor }) => {
    return NextResponse.json(await listChurchImports(actor, listChurchImportsQuery.parse(searchParams(request))));
});

// No Idempotency-Key: it stores a fast hash of the body, which holds the password. A repeated request is refused
// instead, since its upload is already used.
export const POST = apiHandler({ route, sessionOnly: true, idempotency: false }, async (request, { actor }) => {
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = startChurchImportSchema(t).parse(await optionalJson(request));
    return NextResponse.json(await startChurchImport(actor, input), { status: 201 });
});
