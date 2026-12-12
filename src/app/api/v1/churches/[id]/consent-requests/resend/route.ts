import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { resendPendingConsent } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/consent-requests/resend";

export const POST = apiHandler<{ id: string }>({ route, sessionOnly: true }, async (_request, { actor, params }) =>
    NextResponse.json(await resendPendingConsent(await resolveChurchContext(actor, { id: params.id })), { status: 202 }),
);
