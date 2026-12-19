import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler, searchParams } from "@/lib/api/handler";
import { etagOf } from "@/lib/api/concurrency";
import { paginationQuery } from "@/lib/api/pagination";
import { listDelegates, saveDelegate } from "@/features/assistant/service";
import { delegateInput } from "@/features/assistant/schemas";
const route = "/api/v1/churches/[id]/assistant/knowledge/delegates";
export const GET = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    return NextResponse.json(await listDelegates(context, paginationQuery.parse(searchParams(request))));
});
export const POST = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    const result = await saveDelegate(context, delegateInput.parse(await request.json()));
    return NextResponse.json(result, { status: 201, headers: { ETag: etagOf(result.updatedAt) } });
});
