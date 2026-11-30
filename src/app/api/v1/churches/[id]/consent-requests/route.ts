import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { requestAllConsent } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";
export const POST = apiHandler<{ id: string }>({ route: "/api/v1/churches/[id]/consent-requests" }, async (_request, { actor, params }) =>
    NextResponse.json(await requestAllConsent(await resolveChurchContext(actor, { id: params.id })), { status: 202 }),
);
