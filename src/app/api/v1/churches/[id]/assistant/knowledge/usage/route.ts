import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler } from "@/lib/api/handler";
import { getKnowledgeUsage } from "@/features/assistant/service";
const route = "/api/v1/churches/[id]/assistant/knowledge/usage";
export const GET = apiHandler({ route, sessionOnly: true }, async (_request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    return NextResponse.json(await getKnowledgeUsage(context), { headers: { "Cache-Control": "no-store" } });
});
