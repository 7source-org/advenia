import { NextResponse } from "next/server";
import { stopMessage } from "@/features/assistant/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; conversationId: string; messageId: string };
const route = "/api/v1/me/assistant/[id]/conversations/[conversationId]/messages/[messageId]/stop";

export const POST = apiHandler<Params>({ route, sessionOnly: true }, async (_request, { actor, params }) =>
    NextResponse.json(await stopMessage(actor, params.id, params.conversationId, params.messageId)),
);
