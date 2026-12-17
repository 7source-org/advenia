import { NextResponse } from "next/server";
import { optionalJson } from "@/lib/api/body";
import { conversationCreate, conversationsQuery } from "@/features/assistant/schemas";
import { createConversation, listConversations } from "@/features/assistant/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };
const route = "/api/v1/me/assistant/[id]/conversations";

export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) =>
    NextResponse.json(await listConversations(actor, params.id, conversationsQuery.parse(searchParams(request))), {
        headers: { "Cache-Control": "no-store" },
    }),
);

export const POST = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const conversation = await createConversation(actor, params.id, conversationCreate.parse(await optionalJson(request)));
    return NextResponse.json(conversation, { status: 201, headers: { ETag: etagOf(conversation.updatedAt) } });
});
