import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { copyConsentLink } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";
export const POST = apiHandler<{ id: string; personId: string }>(
    { route: "/api/v1/churches/[id]/persons/[personId]/consent-link" },
    async (_request, { actor, params }) =>
        NextResponse.json(await copyConsentLink(await resolveChurchContext(actor, { id: params.id }), params.personId), {
            headers: { "Cache-Control": "no-store" },
        }),
);
