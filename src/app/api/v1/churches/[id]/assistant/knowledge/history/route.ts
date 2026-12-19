import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler, searchParams } from "@/lib/api/handler";
import { knowledgeHistory } from "@/features/assistant/service";
import { knowledgeHistoryQuery } from "@/features/assistant/schemas";
const route = "/api/v1/churches/[id]/assistant/knowledge/history";
export const GET = apiHandler({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    return NextResponse.json(await knowledgeHistory(context, knowledgeHistoryQuery.parse(searchParams(request))));
});
