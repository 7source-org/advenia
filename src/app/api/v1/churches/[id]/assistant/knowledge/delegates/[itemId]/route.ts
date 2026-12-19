import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler } from "@/lib/api/handler";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { changeDelegate } from "@/features/assistant/service";
import { delegateChange } from "@/features/assistant/schemas";
const route = "/api/v1/churches/[id]/assistant/knowledge/delegates/[itemId]";
export const PATCH = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    const { mode } = delegateChange.parse(await request.json());
    const result = (await changeDelegate(context, params.itemId!, mode, expectedVersion(request)))!;
    return NextResponse.json(result, { headers: { ETag: etagOf(result.updatedAt) } });
});
export const DELETE = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    await changeDelegate(context, params.itemId!, null, expectedVersion(request));
    return new NextResponse(null, { status: 204 });
});
