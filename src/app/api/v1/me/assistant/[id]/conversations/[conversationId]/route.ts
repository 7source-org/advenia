import { z } from "zod";
import { NextResponse } from "next/server";
import { conversationChange } from "@/features/assistant/schemas";
import { deleteConversation, getConversation, updateConversation } from "@/features/assistant/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; conversationId: string };
const route = "/api/v1/me/assistant/[id]/conversations/[conversationId]";

export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (_request, { actor, params }) => {
    const conversation = await getConversation(actor, params.id, params.conversationId);
    return NextResponse.json(conversation, { headers: { ETag: etagOf(conversation.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const input = conversationChange.parse(await request.json());
    const conversation = await updateConversation(actor, params.id, params.conversationId, input, expectedVersion(request));
    return NextResponse.json(conversation, { headers: { ETag: etagOf(conversation.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    await deleteConversation(
        actor,
        params.id,
        params.conversationId,
        z
            .stringbool({ truthy: ["true"], falsy: ["false"] })
            .optional()
            .parse(new URL(request.url).searchParams.get("keepTasks") ?? undefined),
    );
    return new Response(null, { status: 204 });
});
