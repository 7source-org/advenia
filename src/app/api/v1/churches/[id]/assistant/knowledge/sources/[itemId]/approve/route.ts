import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler } from "@/lib/api/handler";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { approveSource } from "@/features/assistant/service";
const route = "/api/v1/churches/[id]/assistant/knowledge/sources/[itemId]/approve";
export const POST = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    const result = await approveSource(context, params.itemId!, expectedVersion(request));
    return NextResponse.json(result, { headers: { ETag: etagOf(result.updatedAt) } });
});
