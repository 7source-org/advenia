import { NextResponse } from "next/server";
import { messageChange } from "@/features/assistant/schemas";
import { rateMessage } from "@/features/assistant/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; conversationId: string; messageId: string };
const route = "/api/v1/me/assistant/[id]/conversations/[conversationId]/messages/[messageId]";

export const PATCH = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const { rating } = messageChange.parse(await request.json());
    const message = await rateMessage(actor, params.id, params.conversationId, params.messageId, rating, expectedVersion(request));
    return NextResponse.json(message, { headers: { ETag: etagOf(message.updatedAt) } });
});
