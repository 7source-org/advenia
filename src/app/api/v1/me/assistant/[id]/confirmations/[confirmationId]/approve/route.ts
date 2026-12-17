import { NextResponse } from "next/server";
import { approveConfirmation } from "@/features/assistant/service";
import { expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; confirmationId: string };
const route = "/api/v1/me/assistant/[id]/confirmations/[confirmationId]/approve";

// Approving twice answers the same outcome: the service runs the action once, whoever approves it.
export const POST = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) =>
    NextResponse.json(
        await approveConfirmation(
            actor,
            params.id,
            params.confirmationId,
            {},
            { channel: "conversation", expected: expectedVersion(request) },
        ),
    ),
);
