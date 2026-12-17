import { NextResponse } from "next/server";
import { confirmationApproval } from "@/features/assistant/schemas";
import { approveConfirmation } from "@/features/assistant/service";
import { expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; confirmationId: string };
const route = "/api/v1/me/assistant/[id]/confirmations/[confirmationId]/approve-authenticated";

// The secure form's approval: a signed-in session only, its secrets never stored (no idempotency record of the body).
export const POST = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) => {
    const input = confirmationApproval.parse(await request.json().catch(() => ({})));
    return NextResponse.json(
        await approveConfirmation(actor, params.id, params.confirmationId, input, {
            channel: "authenticated",
            expected: expectedVersion(request),
        }),
    );
});
