import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler } from "@/lib/api/handler";
import { knowledgeEditor } from "@/features/assistant/service";
const route = "/api/v1/churches/[id]/assistant/knowledge/editor";
export const GET = apiHandler({ route, sessionOnly: true }, async (_request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    return NextResponse.json(await knowledgeEditor(context), { headers: { "Cache-Control": "no-store" } });
});
