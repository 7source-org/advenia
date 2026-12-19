import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler, searchParams } from "@/lib/api/handler";
import { etagOf } from "@/lib/api/concurrency";
import { paginationQuery } from "@/lib/api/pagination";
import { listKnowledge, saveCategory } from "@/features/assistant/service";
import { categoryInput } from "@/features/assistant/schemas";
const route = "/api/v1/churches/[id]/assistant/knowledge/categories";
export const GET = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    return NextResponse.json(await listKnowledge(context, "categories", paginationQuery.parse(searchParams(request))));
});
export const POST = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    const result = await saveCategory(context, categoryInput.parse(await request.json()));
    return NextResponse.json(result, { status: 201, headers: { ETag: etagOf(result.updatedAt) } });
});
