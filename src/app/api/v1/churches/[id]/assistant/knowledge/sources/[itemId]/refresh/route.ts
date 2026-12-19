import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler } from "@/lib/api/handler";
import { refreshSource } from "@/features/assistant/service";
const route = "/api/v1/churches/[id]/assistant/knowledge/sources/[itemId]/refresh";
export const POST = apiHandler({ route, sessionOnly: true }, async (_request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    await refreshSource(context, params.itemId!);
    return new NextResponse(null, { status: 202 });
});
