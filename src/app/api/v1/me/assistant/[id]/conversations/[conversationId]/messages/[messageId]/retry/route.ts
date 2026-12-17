import { isVisibleEvent, retryMessage } from "@/features/assistant/service";
import { apiHandler } from "@/lib/api/handler";
import { eventStream } from "@/lib/api/sse";

type Params = { id: string; conversationId: string; messageId: string };
const route = "/api/v1/me/assistant/[id]/conversations/[conversationId]/messages/[messageId]/retry";

export const POST = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) =>
    eventStream(retryMessage(actor, params.id, params.conversationId, params.messageId, request.signal), isVisibleEvent),
);
