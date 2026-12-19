import { NextResponse } from "next/server";
import { knowledgeIndexStatus } from "@/features/assistant/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/instance/ai/knowledge-index", sessionOnly: true }, async (_request, { actor }) =>
    NextResponse.json(await knowledgeIndexStatus(actor), { headers: { "Cache-Control": "no-store" } }),
);
