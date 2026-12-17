import { NextResponse } from "next/server";
import { rejectConfirmation } from "@/features/assistant/service";
import { expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; confirmationId: string };
const route = "/api/v1/me/assistant/[id]/confirmations/[confirmationId]/reject";

export const POST = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) =>
    NextResponse.json(await rejectConfirmation(actor, params.id, params.confirmationId, expectedVersion(request))),
);
