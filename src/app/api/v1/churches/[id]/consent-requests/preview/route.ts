import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { consentRecipientsQuery } from "@/features/privacy/schemas";
import { previewConsentRecipients } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/consent-requests/preview";

export const GET = apiHandler<{ id: string }>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const { scope } = consentRecipientsQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    return NextResponse.json(await previewConsentRecipients(await resolveChurchContext(actor, { id: params.id }), scope));
});
