import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { requestConsent } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";
export const POST = apiHandler<{ id: string; personId: string }>(
    { route: "/api/v1/churches/[id]/persons/[personId]/consent-request" },
    async (_request, { actor, params }) =>
        NextResponse.json(await requestConsent(await resolveChurchContext(actor, { id: params.id }), params.personId)),
);
