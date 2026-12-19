import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler } from "@/lib/api/handler";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { listKnowledge, deleteKnowledge, patchSource } from "@/features/assistant/service";
import { sourceInput } from "@/features/assistant/schemas";
const route = "/api/v1/churches/[id]/assistant/knowledge/sources/[itemId]";
export const GET = apiHandler({ route, sessionOnly: true }, async (_request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    const result = (await listKnowledge(context, "sources", { page: 1, pageSize: 1 }, params.itemId!)).data[0]!;
    return NextResponse.json(result, { headers: { ETag: etagOf(result.updatedAt) } });
});
export const PATCH = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    const result = await patchSource(context, params.itemId!, sourceInput.partial().parse(await request.json()), expectedVersion(request));
    return NextResponse.json(result, { headers: { ETag: etagOf(result.updatedAt) } });
});
export const DELETE = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    await deleteKnowledge(context, "sources", params.itemId!, expectedVersion(request));
    return new NextResponse(null, { status: 204 });
});
