import { NextResponse } from "next/server";
import { getConfirmation } from "@/features/assistant/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; confirmationId: string };
const route = "/api/v1/me/assistant/[id]/confirmations/[confirmationId]";

export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (_request, { actor, params }) => {
    const confirmation = await getConfirmation(actor, params.id, params.confirmationId);
    return NextResponse.json(confirmation, { headers: { ETag: etagOf(confirmation.updatedAt), "Cache-Control": "no-store" } });
});
