import { NextResponse } from "next/server";
import { paginationQuery } from "@/lib/api/pagination";
import { messageCreate } from "@/features/assistant/schemas";
import { isVisibleEvent, listMessages, sendMessage } from "@/features/assistant/service";
import { apiHandler, searchParams } from "@/lib/api/handler";
import { eventStream } from "@/lib/api/sse";

type Params = { id: string; conversationId: string };
const route = "/api/v1/me/assistant/[id]/conversations/[conversationId]/messages";

export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) =>
    NextResponse.json(await listMessages(actor, params.id, params.conversationId, paginationQuery.parse(searchParams(request))), {
        headers: { "Cache-Control": "no-store" },
    }),
);

// A streamed answer is never stored whole for Idempotency-Key replays.
export const POST = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) => {
    const input = messageCreate.parse(await request.json());
    return eventStream(sendMessage(actor, params.id, params.conversationId, input, request.signal), isVisibleEvent);
});
